// Renders NUL-separated Markdown documents from stdin with GitHub's
// extensions and writes NUL-separated HTML to stdout.
//
// With the `links` argument, it writes the links and images of each document
// instead, in tree order: one record per node, ended by U+001E, with fields
// separated by U+001F: `link`, `image`, or `autolink`, then the url and the
// title. Nodes inside an image are left out, because they render as its alt
// text. Links mode leaves out the tasklist extension: on GitHub, a defined
// reference wins over task syntax (the `task-reference` probe).
// See notes/gfm-comments/github-oracle.md#links-mode.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "cmark-gfm.h"
#include "cmark-gfm-core-extensions.h"
#include "buffer.h"
#include "cmark_ctype.h"
#include "houdini.h"

static const char *extensions[] = {"table", "strikethrough", "autolink", "tagfilter", "tasklist"};

// Whether the source at `at` is `[`, then `text`, then `]`, decoding the
// backslash escapes and entities between the brackets as the inline parser
// does (`handle_backslash` and `handle_entity` in inlines.c).
static int brackets_text(const char *at, const char *end, const char *text) {
  if (at >= end || *at != '[') {
    return 0;
  }
  size_t text_len = strlen(text);
  cmark_strbuf decoded = CMARK_BUF_INIT(cmark_get_default_mem_allocator());
  const char *next = at + 1;
  while (next < end && *next != ']' && (size_t)decoded.size < text_len) {
    if (*next == '\\' && next + 1 < end && cmark_ispunct((unsigned char)next[1])) {
      cmark_strbuf_putc(&decoded, next[1]);
      next += 2;
      continue;
    }
    if (*next == '&') {
      bufsize_t used = houdini_unescape_ent(&decoded, (const uint8_t *)next + 1, (bufsize_t)(end - next - 1));
      if (used > 0) {
        next += 1 + used;
        continue;
      }
    }
    cmark_strbuf_putc(&decoded, *next);
    next++;
  }
  int same = next < end && *next == ']' && (size_t)decoded.size == text_len
      && memcmp(decoded.ptr, text, text_len) == 0;
  cmark_strbuf_free(&decoded);
  return same;
}

// The tree does not mark autolinks. An autolink has an empty title and one
// text child that is its url, or its url without `mailto:` or `http://`.
// A bracket link can have the same shape, such as `[http://a](http://a)`, so
// such a node is a bracket link only when its start position holds `[`, its
// text, and `]`. A `[` alone is not enough: inline source positions in this
// version are approximate and can point at another link. After
// `* [a](u) -\n  b <<t@p.co>> c\n* [x](y)`, the email autolink starts at
// the next item's `[x]`.
static int is_autolink(cmark_node *node, const char *buf, size_t len, const size_t *lines, int line_count) {
  const char *title = cmark_node_get_title(node);
  cmark_node *child = cmark_node_first_child(node);
  if ((title && *title) || !child || cmark_node_next(child) || cmark_node_get_type(child) != CMARK_NODE_TEXT) {
    return 0;
  }
  const char *url = cmark_node_get_url(node);
  const char *text = cmark_node_get_literal(child);
  if (!url || !text) {
    return 0;
  }
  if (strcmp(url, text) != 0
      && !(strncmp(url, "mailto:", 7) == 0 && strcmp(url + 7, text) == 0)
      && !(strncmp(url, "http://", 7) == 0 && strcmp(url + 7, text) == 0)) {
    return 0;
  }
  int line = cmark_node_get_start_line(node);
  int column = cmark_node_get_start_column(node);
  if (line < 1 || line > line_count || column < 1) {
    return 1;
  }
  size_t offset = lines[line - 1] + (size_t)column - 1;
  return !(offset < len && brackets_text(buf + offset, buf + len, text));
}

static void write_links(cmark_node *doc, const char *buf, size_t len) {
  int line_count = 1;
  for (size_t i = 0; i < len; i++) {
    if (buf[i] == '\n') line_count++;
  }
  size_t *lines = malloc(sizeof *lines * (size_t)line_count);
  lines[0] = 0;
  for (size_t i = 0, line = 1; i < len; i++) {
    if (buf[i] == '\n') lines[line++] = i + 1;
  }
  cmark_iter *iter = cmark_iter_new(doc);
  int images = 0;
  cmark_event_type event;
  while ((event = cmark_iter_next(iter)) != CMARK_EVENT_DONE) {
    cmark_node *node = cmark_iter_get_node(iter);
    cmark_node_type type = cmark_node_get_type(node);
    if (type != CMARK_NODE_LINK && type != CMARK_NODE_IMAGE) {
      continue;
    }
    if (event == CMARK_EVENT_EXIT) {
      if (type == CMARK_NODE_IMAGE) images--;
      continue;
    }
    if (images == 0) {
      const char *kind = type == CMARK_NODE_IMAGE
        ? "image"
        : (is_autolink(node, buf, len, lines, line_count) ? "autolink" : "link");
      const char *url = cmark_node_get_url(node);
      const char *title = cmark_node_get_title(node);
      printf("%s\x1f%s\x1f%s\x1e", kind, url ? url : "", title ? title : "");
    }
    if (type == CMARK_NODE_IMAGE) images++;
  }
  cmark_iter_free(iter);
  free(lines);
}

int main(int argc, char **argv) {
  int links = argc > 1 && strcmp(argv[1], "links") == 0;
  // Source positions only add the inline positions that the autolink check
  // reads; they do not change the tree.
  int options = CMARK_OPT_UNSAFE | CMARK_OPT_GITHUB_PRE_LANG | CMARK_OPT_FOOTNOTES
    | (links ? CMARK_OPT_SOURCEPOS : 0);
  cmark_gfm_core_extensions_ensure_registered();
  size_t cap = 1 << 20, len = 0;
  char *buf = malloc(cap);
  int c;
  for (;;) {
    c = getchar();
    if (c == EOF || c == 0) {
      if (c == EOF && len == 0) break;
      cmark_parser *parser = cmark_parser_new(options);
      for (size_t i = 0; i < sizeof extensions / sizeof *extensions; i++) {
        if (links && strcmp(extensions[i], "tasklist") == 0) continue;
        cmark_parser_attach_syntax_extension(parser, cmark_find_syntax_extension(extensions[i]));
      }
      cmark_parser_feed(parser, buf, len);
      cmark_node *doc = cmark_parser_finish(parser);
      if (links) {
        write_links(doc, buf, len);
      } else {
        char *html = cmark_render_html(doc, options, cmark_parser_get_syntax_extensions(parser));
        fputs(html, stdout);
        free(html);
      }
      putchar(0);
      cmark_node_free(doc);
      cmark_parser_free(parser);
      len = 0;
      if (c == EOF) break;
      continue;
    }
    if (len + 1 >= cap) buf = realloc(buf, cap *= 2);
    buf[len++] = (char)c;
  }
  fflush(stdout);
  return 0;
}
