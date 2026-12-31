# Askable Page

**Turn a PDF into one web page that answers questions about it.**
No server, no account, no API key.

![A reader asks a rental agreement when the trash is picked up. The page marks the line about rubbish and writes the answer.](docs/demo.gif)

**[Make a page](https://swaingithub.github.io/askable-page/)** · **[Try a finished one](https://swaingithub.github.io/askable-page/example.html)**

## How it works

1. Drop a PDF, text or Markdown file on the tool and save the page.
2. Send that one file to anyone, or put it on any website.
3. They ask a question. The line that answers it is marked at once.

The search finds lines that use other words, too: "trash" finds "rubbish". Readers who also want
written answers can download a small AI once (0.4 or 1.1 GB). It runs in their own browser.

## Private by design

- Your document never leaves your computer. The tool's
  [security policy](src/maker.html) allows no connection at all.
- A finished page may only contact the sites the AI is downloaded from, so questions stay with the
  reader.
- Everyone who gets a page can read the whole document. Only send it to people who may.

## What to expect

The AI is small. Its answers are checked against the document, and numbers that aren't in it are
removed, but it still makes mistakes. That is why every answer shows its lines.

| Test with the 1.1 GB model | Right |
|---|---|
| Rental agreement, 2 pages, used while building | 23 of 24 |
| Company policy, 1 page, never seen before | 30 of 30, one or two incomplete |
| Shell manual, 51 pages | 5 of 6 |

The 0.4 GB model is much weaker: 16 of 24 on the rental agreement. In five more cases it wrote no
answer, but the page still showed the right line.

These are small tests by the author, with short questions in English.

- Written answers need a computer with a recent graphics chip, and Chrome, Edge or Brave. Tested in
  Chrome on a Mac. Firefox on a Mac and phones get the search only. Safari is not tested yet.
- It works best with English.
- Scans don't work, because they have no text.
- A page is 5 to 7 MB, plus the size of your file.

## Build it yourself

You need Python 3.9 or newer, and nothing else:

```bash
python3 build.py
```

This writes the tool to `site/index.html` and the example to `site/example.html`. Both also work
when you open them from your disk.

| Folder | What is in it |
|---|---|
| `src/page.*` | the page that readers get: search, AI and checks |
| `src/maker.*` | the tool that makes it |
| `vendor/` | the libraries and the table of word meanings |

## Thanks to

[WebLLM](https://github.com/mlc-ai/web-llm) and [PDF.js](https://github.com/mozilla/pdf.js)
(Apache 2.0), [Qwen](https://huggingface.co/Qwen) models (Apache 2.0), and
[potion-multilingual-128M](https://huggingface.co/minishlab/potion-multilingual-128M) by Minish
(MIT) for the word meanings.

The example agreement is made up. Askable Page itself has the [MIT licence](LICENSE).
