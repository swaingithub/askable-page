# Askable Page

**Turn a PDF into one web page that answers questions about it.**
No server, no account, no API key.

![A reader asks a rental agreement when the trash is picked up. The page marks the line about rubbish and writes the answer.](docs/demo.gif)

**[Make a page](https://swaingithub.github.io/askable-page/)** · **[Try a finished one](https://swaingithub.github.io/askable-page/example.html)**

## How it works

1. Drop a PDF, text or Markdown file on the tool and save the page.
2. Send that one file to anyone, or put it on any website.
3. They ask a question. The line that answers it is marked at once, also on a phone.

A small AI for search is **inside the page**. It knows that "trash" is "rubbish" and that
"warranty" is "guarantee", and it answers in about 15 milliseconds. Nothing is downloaded.

Readers who also want written answers can download a larger AI once (0.4 or 1.1 GB). It runs in
their own browser, and its sentence stands below the line it comes from.

The page remembers the last question, so people can go on with "And the owner?" or "How often?".
In a test document of 363 lines, 22 of 24 such follow-ups found the right line first, against 13
without this memory. (The settings were chosen with the same questions, so expect a little less.)
Nothing of it is saved.

When a page is on a website, a link can open it with a question: `page.html#ask=Can I keep a dog?`

## Private by design

- Your document never leaves your computer. The tool's
  [security policy](src/maker.html) allows no connection at all.
- A finished page may only contact the sites the AI is downloaded from, so questions stay with the
  reader.
- Everyone who gets a page can read the whole document. Only send it to people who may.

## How good is it?

158 questions about eight documents, asked in everyday words that often differ from the text:

| | Right line first | Right line in the top 3 |
|---|---|---|
| Search by words and word meanings | 62% | 77% |
| **With the small AI inside the page** | **79%** | **91%** |
| A travel insurance policy that was kept aside until the end | 18 of 22 | 20 of 22 |

It is best with documents of a few pages. In a 51-page technical manual, the right line was in the
top 3 for only 4 of 12 questions.

A harder test with three new documents and 93 questions in ten styles, such as typos, single words,
slang and people who only tell what happened ("The treadmill is making a strange noise"): the right
line was first for 61 and among the lines on the page for 71. Direct questions were all right, but
only 4 of 12 of those stories had the right line first. A few rules were improved after looking at two
of these documents, so new documents may do a little worse.

The larger AI was asked 14 questions about things that are not in the documents, and it invented
no answer.

Written answers (1.1 GB model): of 42 questions about two documents, 30 answers came from the right
line at the first try, 1 from a wrong one, and for 11 it gave no answer. Then the marked line stands
alone. The 0.4 GB model makes more mistakes.

These are the author's own tests, in English.

- It works best with English. Scans don't work, because they have no text.
- Written answers need a computer with a recent graphics chip, and Chrome, Edge or Brave. Tested in
  Chrome on a Mac. Firefox and phones get the search only. Safari is not tested yet.
- A page is about 15 MB, plus the size of your file.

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
| `src/search.js`, `src/mind.js` | the search, and the small AI in plain JavaScript |
| `vendor/` | the libraries, the small AI and the table of word meanings |

## Thanks to

[WebLLM](https://github.com/mlc-ai/web-llm) and [PDF.js](https://github.com/mozilla/pdf.js)
(Apache 2.0),
[all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache 2.0, made
smaller here: 4 bits for each weight and 12,000 word parts), [Qwen](https://huggingface.co/Qwen) models (Apache 2.0), and
[potion-multilingual-128M](https://huggingface.co/minishlab/potion-multilingual-128M) by Minish
(MIT) for the word meanings.

The example agreement is made up. Askable Page itself has the [MIT licence](LICENSE).
