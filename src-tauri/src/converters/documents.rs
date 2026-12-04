use docx_rs::{Docx, Paragraph, Run};
use std::fs::File;
use std::path::Path;

pub fn is_text_like_ext(ext: &str) -> bool {
    matches!(ext, "txt" | "md" | "markdown" | "log")
}

/// Parses inline markdown markers (`**bold**`, `*italic*`, `` `code` ``) into styled DOCX runs.
fn append_inline_runs(mut paragraph: Paragraph, text: &str, base_size: usize, force_bold: bool) -> Paragraph {
    let chars: Vec<char> = text.chars().collect();
    let len = chars.len();
    let mut i = 0;
    let mut buf = String::new();

    let flush_plain = |p: Paragraph, s: &mut String| -> Paragraph {
        if s.is_empty() {
            return p;
        }
        let mut run = Run::new().add_text(std::mem::take(s)).size(base_size);
        if force_bold {
            run = run.bold();
        }
        p.add_run(run)
    };

    while i < len {
        // Bold **...**
        if i + 1 < len && chars[i] == '*' && chars[i + 1] == '*' {
            if let Some(end) = (i + 2..len.saturating_sub(1))
                .find(|&j| chars[j] == '*' && chars[j + 1] == '*')
            {
                paragraph = flush_plain(paragraph, &mut buf);
                let inner: String = chars[i + 2..end].iter().collect();
                paragraph = paragraph.add_run(Run::new().add_text(inner).size(base_size).bold());
                i = end + 2;
                continue;
            }
        }

        // Inline code `...`
        if chars[i] == '`' {
            if let Some(end) = (i + 1..len).find(|&j| chars[j] == '`') {
                paragraph = flush_plain(paragraph, &mut buf);
                let inner: String = chars[i + 1..end].iter().collect();
                let mut run = Run::new().add_text(inner).size(base_size.saturating_sub(2).max(16));
                if force_bold {
                    run = run.bold();
                }
                paragraph = paragraph.add_run(run);
                i = end + 1;
                continue;
            }
        }

        // Italic *...*
        if chars[i] == '*' {
            if let Some(end) = (i + 1..len).find(|&j| chars[j] == '*') {
                paragraph = flush_plain(paragraph, &mut buf);
                let inner: String = chars[i + 1..end].iter().collect();
                let mut run = Run::new().add_text(inner).size(base_size).italic();
                if force_bold {
                    run = run.bold();
                }
                paragraph = paragraph.add_run(run);
                i = end + 1;
                continue;
            }
        }

        buf.push(chars[i]);
        i += 1;
    }

    flush_plain(paragraph, &mut buf)
}

/// Converts plain text, clipboard text, or Markdown into a `.docx` document using pure-Rust `docx-rs`.
pub fn text_to_docx(input_path: &Path, output_path: &Path) -> Result<(), String> {
    let raw = std::fs::read_to_string(input_path)
        .map_err(|e| format!("Failed to read text file '{}': {e}", input_path.display()))?;

    let mut docx = Docx::new();

    for line in raw.lines() {
        let trimmed = line.trim_end();

        if trimmed.is_empty() {
            docx = docx.add_paragraph(Paragraph::new());
            continue;
        }

        if let Some(h1) = trimmed.strip_prefix("# ") {
            let p = append_inline_runs(Paragraph::new(), h1.trim(), 36, true);
            docx = docx.add_paragraph(p);
        } else if let Some(h2) = trimmed.strip_prefix("## ") {
            let p = append_inline_runs(Paragraph::new(), h2.trim(), 30, true);
            docx = docx.add_paragraph(p);
        } else if let Some(h3) = trimmed.strip_prefix("### ") {
            let p = append_inline_runs(Paragraph::new(), h3.trim(), 26, true);
            docx = docx.add_paragraph(p);
        } else if let Some(bullet) = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "))
        {
            let p = Paragraph::new().add_run(Run::new().add_text("•  ").size(22));
            let p = append_inline_runs(p, bullet.trim(), 22, false);
            docx = docx.add_paragraph(p);
        } else {
            let p = append_inline_runs(Paragraph::new(), trimmed, 22, false);
            docx = docx.add_paragraph(p);
        }
    }

    let file = File::create(output_path)
        .map_err(|e| format!("Failed to create DOCX '{}': {e}", output_path.display()))?;

    docx.build()
        .pack(file)
        .map_err(|e| format!("Failed to pack DOCX document: {e}"))?;

    Ok(())
}

