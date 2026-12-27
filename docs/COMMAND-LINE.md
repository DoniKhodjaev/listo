# Listo in the terminal

[Русский](COMMAND-LINE.ru.md)

The `listo` command runs tools and workflows without the app window: from a terminal, on a schedule or from your own script. The same engines do the work, and your documents stay on your computer here too. 83 of the 95 tools work this way.

```sh
listo merge contract.pdf appendix.pdf -o all.pdf
```

Only the desktop app has this command. The site does not.

## Turn it on

| Where | What to do |
| --- | --- |
| **Windows** | In the Listo settings, find “Terminal” and turn on “The listo command”. Then open a new terminal window: the ones that are already open do not know the command yet |
| **Windows without installing** | The same. If you move the Listo folder, open the app once, and the command works again |
| **macOS** | In the same part of the settings, copy the line and run it in the Terminal. It asks for the password of your computer |
| **Ubuntu, Debian, Mint** | Nothing: the deb package adds the command |
| **AppImage** | Write `./Listo-Linux.AppImage --` instead of `listo` |

## Examples

```sh
# Recognize every scan in a folder and save them as Word documents
listo ocr scans --langs en --output docx -o texts

# Compress a report to five megabytes
listo compress report.pdf --target-mb 5

# Translate a contract into German and keep its layout
listo translate contract.pdf --to de

# Sign with a certificate and add a timestamp
listo sign contract.pdf --pfx signature.pfx --time

# Take pages 1–3 and 8 into a separate file
listo extract report.pdf --pages "1-3, 8" -o excerpt.pdf

# Fill in a form for every row of a spreadsheet
listo mail-merge form.pdf --table staff.xlsx -o letters

# Save a web page
listo url-to-pdf https://example.com -o page.pdf

# Take a whole stack through a ready workflow
listo run "Clean up a scan" scans -o done
```

## How a command is written

`listo <tool> files… [options]`

**Tool.** `listo tools` shows the whole list, and `listo help compress` describes one tool: which files it takes and what you can set. Listo notices a typo and suggests a similar word.

**Files.** Name a file, a folder or a pattern such as `*.pdf`. From a folder Listo takes the files that lie right in it, by number and name: “scan 2” before “scan 10”. On macOS and Linux the terminal itself expands the asterisk, and it puts “scan 10” first. Put the pattern in quotes, and Listo sorts the files.

**Options.** They have the same names in every language. An option you leave out keeps the value the app starts with. The prefix `no-` turns something off: `--no-bookmarks`.

**Result.** The original file does not change. The new one appears next to it and gets a number if that name is taken.

| Option | Where the result goes |
| --- | --- |
| `-o done` | into the folder `done`. If there is none, Listo creates it |
| `-o result.pdf` | into this file. If there are several results, their names get numbers |
| `-o page.webp` | into this file, and Listo takes the format from the name |
| `-o -` | to the next program in the chain |
| `--overwrite` | over a file that is already there |

You see the progress while you are looking at the terminal. Ctrl+C stops the command and leaves no unfinished files behind.

## Workflows

`listo workflows` shows the ready workflows and the ones you put together in the app. You can also run a workflow from a file, saved with “Save to file”:

```sh
listo run workflow.json contract.docx
```

Listo does not store passwords. If a workflow needs one, add it to the command or put it into a variable.

## Passwords

A password written in the command stays in the history of the terminal and is visible in the list of processes. A variable is safer:

| Variable | Instead of the option |
| --- | --- |
| `LISTO_PASSWORD` | `--password`: opens protected files |
| `LISTO_OPEN_PASSWORD` | `--open-password`: the password to set for opening |
| `LISTO_OWNER_PASSWORD` | `--owner-password`: the password that lifts the restrictions |
| `LISTO_PFX_PASSWORD` | `--pfx-password`: the password of the certificate file |

## In scripts

The names of finished files go to the standard output, one per line. Errors and progress go to stderr. The option `-q` leaves only the errors.

| Code | What it means |
| --- | --- |
| `0` | everything worked |
| `1` | some or all of the files could not be processed, stderr says why |
| `2` | there is a mistake in the command, and nothing was started |
| `130` | the command was stopped |

A single hyphen instead of a file means “take what the previous program hands over”:

```sh
curl -s https://example.com/report.pdf | listo to-text - -o - | grep -i total
```

Listo speaks the language of the app. `LISTO_LANG` sets another one: `en`, `es`, `de`, `fr`, `pt` or `ru`.

The number of files processed at the same time comes from the settings of the app. The two also share the dictionaries for recognition and translation, and each is downloaded once.

### PowerShell

Windows PowerShell 5.1 and PowerShell before version 7.4 pass only text between programs, which [damages a PDF](https://learn.microsoft.com/en-us/powershell/scripting/whats-new/what-s-new-in-powershell-74) on the way. Save the result with `-o` instead of `>` or `|`.

If a script reads the output and letters such as é or ü arrive broken, run this before the command:

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8
```

### A server without a screen

The command from the deb package does not need a screen. An AppImage has to be told that there is none:

```sh
./Listo-Linux.AppImage --log-level=3 --ozone-platform=headless -- compress report.pdf -o small.pdf
```

The command does not start as root: Chromium, which Listo runs on, does not allow it. Create an ordinary user for it.

## What works only in the window

These tools have a screen of their own and cannot run without the window: “Summarize”, “Search all files”, “Compare two files”, “File details”, “Read aloud”, “Scan with camera”, “Request signatures”, “Sign a request”, “Verify signature”, “Check PDF/A”, “Checksum” and “Fill in a form”. Do you need one of them in the terminal? [Open an issue](../../../issues).
