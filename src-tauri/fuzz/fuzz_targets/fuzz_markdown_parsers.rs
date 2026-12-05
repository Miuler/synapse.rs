#![no_main]

use app_lib::domain::note::note_content::NoteContent;
use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    if let Ok(text) = std::str::from_utf8(data) {
        let lines: Vec<&str> = text.lines().collect();
        let _ = NoteContent::toc(&lines);
        let _ = NoteContent::diagram_block_counts(&lines);
        let _ = NoteContent::diagrams(&lines, "mermaid");
        let _ = NoteContent::clean_snippet(text, 200);
        let _ = NoteContent::estimate_tokens(text);
    }
});
