# Free42 / DM42 State Analyzer

A single-file HTML tool that opens Free42 and DM42 state files (`.f42`) and shows what is in them: how much memory the programs, variables, registers and matrices use, how programs call each other and which variables they touch, and a cross-referenced disassembly of every program. It can also copy, move, delete and reorder programs and variables between states, and write the result back out as a new `.f42` file.

Everything runs locally in your browser. The state file is never uploaded, and the page makes no network requests.

![Memory overview](screenshots/screenshot_overview.png)

## Quick start

1. Download `Free42-State-Analyzer.html`.
2. Open it in a current browser (Chrome, Edge, Firefox, Safari). No server or install is needed.
3. Click **Open .f42 state file(s)…**, or drop one or more state files anywhere on the page. A dropped `.raw`, `.txt` or `.hp42s` file is imported as programs into the current state.

## What it does

### Memory overview
Cards and size bars show how the state's memory is split between programs, variables, registers, matrices and the rest. The "payload" figures are a simple model. Free42 itself does not enforce a memory limit, so treat them as a guide.

### Programs
- Lists all programs with size, labels and what each calls or uses.
- **Drag the grip handle** to reorder programs. Return-stack entries are remapped, and the change can be undone.
- Click a program to open its **disassembly**. Nesting is indented, and `GTO`/`XEQ` operands are links: local labels scroll to the target line, and global labels open the target program at its `LBL`. Variable and register operands are cross-referenced as well.

![Program details](screenshots/screenshot_program_details.png)

### Program editor
- The program dialog has an **Edit…** button next to the disassembly. It turns the listing into a text box (one instruction per line, the notation of the disassembly). The text is checked as you type; problems are listed with clickable line numbers and **Apply** stays disabled until they are fixed.
- Lines you do not touch keep their exact original bytes; only changed or new lines are re-assembled. The status line shows how many lines changed and the new size in bytes. A line `END` splits the text into several programs.
- **Apply** replaces the program in the loaded state (locked flag, current program, program counter and return stack are carried over) and can be undone from the notification. Ctrl+Enter applies; Revert restores the original text.

### Program files: export and import (.raw / .txt)
- **Export** (Programs tab, program dialog, and the Dependencies inspector) saves programs as a **.raw** file (the HP-42S raw program format that Free42 and the DM42 import and export) or as a **.txt** listing. The dialog is the same everywhere: from a program, from the dependency graph or from the Programs tab you pick which of the programs in the chain go into the file, and several programs are written to one file.
- **Import .raw / .txt** (Programs tab, or drop the file on the page) uses the same dialog as copying between states: new, identical and conflicting programs are shown, conflicts can be overwritten per program, and the import can be undone. A final program without END gets one.
- Program files contain code only. The export dialog lists the stored variables and registers the exported programs use, so you know what else to bring along.
- Program files are recognized by their content, not their extension: raw bytecode always contains control bytes, anything else is read as text, so `.txt`, `.hp42s` and similar names all work.
- **Import .txt** reads a listing in the notation of the disassembly (the same text the **.txt** export writes). One instruction per line, e.g. `LBL "FOO"`, `1.5ᴇ3`, `STO 05`, `XEQ IND ST X`, `KEY 1 GTO "A"`; line numbers, `{ … Byte Prgm }` headers and comments are ignored (a comment starts with `;`, `//` or `@`, on its own line or after an instruction; these characters inside a "quoted" string are kept), and a program without a final `END`/`.END.` gets one. The text is translated by a built-in assembler that follows Free42's own program export; if any line cannot be read, nothing is imported and the dialog lists every problem line.

### Variables and registers
- Every variable with type, size and full value.
- Real and complex matrices appear as a scrollable grid with sticky headers. Strings are wrapped, and lists can be nested.

### Dependencies
An interactive force-directed graph of programs, variables and registers, with call edges and data-use edges.

- Filter nodes and edges by kind, search by name, and show or hide labels.
- **Highlight modes**: for example "all it depends on" or "all that depends on it". Hovering a node applies the highlight, and clicking selects it.
- Double-click a node to open its details. Pin nodes, release pins, re-layout and fit to view.
- Unresolved references are flagged. The DM42 virtual variables (`DevID`, `GrMod`, `ResX`, `ResY`, `Vbat`, `RefLCD`) are recognized and not reported as missing.

![Dependency graph](screenshots/screenshot_dependencies.png)

### Findings
Lists problems such as unresolved calls, unused programs and variables, and parse warnings. Items are arranged in two balanced columns.

### Multiple states and Split view
Load as many states as you like. Chips in the sidebar switch between them, and you can rename, download or remove each state from its chip.

**Split view** shows two states side by side. Drag a program or variable from one pane to the other to **copy** or **move** it. The transfer dialog:
- computes the dependency closure, so programs a program calls and variables it uses can be brought along (tick **Include** for each);
- reports name conflicts;
- shows what will remain in the source state afterwards (removed, kept, or stays);
- converts number formats when the states differ (decimal and binary);
- unshares matrices and lists that were shared between variables.

Deleting also computes what else is affected. Transfers, deletions and reorders can be undone.

![Split view](screenshots/screenshot_split_view.png)

### New empty state
Creates a fresh state without a calculator. There are three choices:

| Choice | Result |
|---|---|
| **Free42, truly empty** | Free42 state version 59 with a "Memory Clear" display and default flags |
| **DM42, truly empty** | DM42 state version 53, built from a clean DM42 state |
| **Based on a loaded state** | Keeps the loaded state's modes, flags and platform data, and clears programs, variables, stack and menus |

### Saving
- **Download state (.f42)** writes the current state to a file. A state you haven't modified is written byte for byte as it was read. For a modified state, programs, program metadata and variables are rewritten, and all other sections are copied from the original bytes.
- **Export analysis (JSON)** exports the analysis results.

### Dark mode
The page follows the browser's color scheme. The sun/moon button in the sidebar overrides it, and the choice is remembered.

## Supported files

- Free42 and DM42 state files, state versions 33 to 59, in decimal and binary number format.
- DM42 platform data after the core state is preserved.
- **Not supported:** Plus42 state files. They use a different format and are rejected with an error.

## Compatibility notes

Tested by the author with real calculators and software:
- Free42 loads the empty Free42 state and the empty DM42 state.
- The DM42 loads the empty DM42 state and a DM42 state based on one of its own files.
- The DM42 rejects Free42 version 59 states ("State File Too New"). Use the DM42 template, or **Based on a loaded state** from a DM42 file, for DM42 targets.

## Limitations

- Copying programs from a newer-version state into an older one does not check for commands the older version lacks.
- Modified states have not been tested on every device or version. **Keep backups of your state files.**
- Memory sizes are a model, not exact accounting.

## Browser requirements

A reasonably recent browser supporting `<dialog>`, `color-mix()` and `:has()`.

## Building from source

The released page is a single generated file. To rebuild it:

```
python3 build.py Free42-State-Analyzer.html
```

| Path | Content |
|---|---|
| `src/template.html`, `src/style.css` | page skeleton and styles |
| `src/core.js` | state parser, analysis, transfer/delete, state writer |
| `src/app/*.js` | user interface (concatenated in the order listed in `build.py`) |
| `src/tables.json` | command/opcode tables, generated by `src/gen_tables.py <free42>/common tables.json` from the Free42 sources |
| `tests/roundtrip.js` | `node tests/roundtrip.js`: checks the assembler/disassembler on every command (assemble → decode → text → assemble) and the program editor core |
| `src/dm42_template.b64` | base64 of a clean DM42 state, used for "DM42, truly empty" |

No dependencies beyond Python 3 are needed.

## Credits and license

The file format knowledge, command tables and display font glyphs are ported from [Free42](https://thomasokken.com/free42/) by Thomas Okken, which is released under the GNU General Public License v2. This project is not affiliated with or endorsed by Thomas Okken or SwissMicros. Free42 is a trademark of its respective owner and DM42 is a product of SwissMicros.

The page embeds a clean DM42 state file as the template for new DM42 states.

Because the project derives from GPL-licensed code, it should be distributed under a GPL-compatible license. See `LICENSE`.
