use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

use lopdf::{Dictionary, Document, Object, ObjectId};

use super::{ConversionResult, output_parent};

pub enum PageAction {
    Keep,
    Remove,
    Split,
}

pub fn page_count(input: &Path) -> ConversionResult<usize> {
    Ok(load(input)?.get_pages().len())
}

pub fn organize_document(
    input: &Path,
    output: &Path,
    action: PageAction,
    selection: &str,
    rotation: i64,
    rotation_pages: &str,
) -> ConversionResult<usize> {
    if !matches!(rotation, 0 | 90 | 180 | 270) {
        return Err("Choose a rotation of 0, 90, 180 or 270 degrees.".into());
    }
    let mut pdf = load(input)?;
    let pages = pdf.get_pages();
    let total = u32::try_from(pages.len())?;
    let selected = parse_pages(selection, total)?;
    let ordered = if matches!(action, PageAction::Remove) {
        if selection.trim().is_empty() {
            return Err("Enter the pages to remove.".into());
        }
        let removed: HashSet<_> = selected.into_iter().collect();
        (1..=total).filter(|page| !removed.contains(page)).collect()
    } else {
        selected
    };
    if ordered.is_empty() {
        return Err("Keep at least one page.".into());
    }

    if rotation != 0 {
        for number in parse_pages(rotation_pages, total)? {
            let id = pages[&number];
            let original = inherited_page_values(&pdf, id)?
                .get(b"Rotate")
                .and_then(Object::as_i64)
                .unwrap_or(0);
            pdf.get_dictionary_mut(id)?
                .set("Rotate", (original.rem_euclid(360) + rotation) % 360);
        }
    }

    if matches!(action, PageAction::Split) {
        if output.exists() {
            return Err(format!("Output folder already exists: {}", output.display()).into());
        }
        let folder = tempfile::tempdir_in(output_parent(output))?;
        for (index, page) in ordered.iter().enumerate() {
            let mut single = pdf.clone();
            select_pages(&mut single, &[*page])?;
            single.save(folder.path().join(format!("page-{:04}.pdf", index + 1)))?;
        }
        fs::rename(folder.path(), output)?;
    } else {
        if output
            .canonicalize()
            .ok()
            .is_some_and(|path| input.canonicalize().ok() == Some(path))
        {
            return Err("Choose an output path different from the input.".into());
        }
        select_pages(&mut pdf, &ordered)?;
        let mut file = tempfile::NamedTempFile::new_in(output_parent(output))?;
        pdf.save_to(file.as_file_mut())?;
        file.persist(output)?;
    }
    Ok(ordered.len())
}

/// Joins whole documents, in order, into one PDF written to `output`.
pub(super) fn merge_documents(inputs: &[PathBuf], output: &Path) -> ConversionResult<()> {
    let mut merged = Document::with_version("1.7");
    let mut kids = Vec::new();
    for input in inputs {
        let mut pdf = load(input).map_err(|error| format!("{}: {error}", input.display()))?;
        pdf.renumber_objects_with(merged.max_id + 1);
        merged.max_id = pdf.max_id;
        if pdf.version > merged.version {
            merged.version = pdf.version.clone();
        }

        // Pages lose their old tree, so they carry what they inherited from it.
        let mut pages = Vec::new();
        for id in pdf.get_pages().into_values() {
            pages.push((id, inherited_page_values(&pdf, id)?));
        }
        merged.objects.append(&mut pdf.objects);
        for (id, values) in pages {
            let page = merged.get_dictionary_mut(id)?;
            for (key, value) in values.iter() {
                page.set(key.clone(), value.clone());
            }
            kids.push(Object::Reference(id));
        }
    }
    if kids.is_empty() {
        return Err("The PDF files do not contain any pages.".into());
    }

    let tree_id = merged.new_object_id();
    for kid in &kids {
        merged
            .get_dictionary_mut(kid.as_reference()?)?
            .set("Parent", Object::Reference(tree_id));
    }
    let count = i64::try_from(kids.len())?;
    let mut tree = Dictionary::new();
    tree.set("Type", Object::Name(b"Pages".to_vec()));
    tree.set("Kids", Object::Array(kids));
    tree.set("Count", count);
    merged.objects.insert(tree_id, Object::Dictionary(tree));

    let mut catalog = Dictionary::new();
    catalog.set("Type", Object::Name(b"Catalog".to_vec()));
    catalog.set("Pages", Object::Reference(tree_id));
    let catalog_id = merged.add_object(catalog);
    merged.trailer.set("Root", Object::Reference(catalog_id));

    // The source catalogs and page trees are no longer reachable.
    merged.prune_objects();
    merged.renumber_objects();
    merged.save_to(&mut fs::File::create(output)?)?;
    Ok(())
}

fn load(input: &Path) -> ConversionResult<Document> {
    let pdf = Document::load(input)?;
    if pdf.is_encrypted() {
        return Err("Encrypted PDFs are not supported for page operations.".into());
    }
    Ok(pdf)
}

fn parse_pages(selection: &str, total: u32) -> ConversionResult<Vec<u32>> {
    if selection.trim().is_empty() {
        return Ok((1..=total).collect());
    }

    let mut ordered = Vec::new();
    let mut seen = HashSet::new();
    let parse = |number: &str| -> ConversionResult<u32> {
        let number = number.trim().parse::<u32>()?;
        if number == 0 || number > total {
            return Err(format!("Page {number} is outside the range 1–{total}.").into());
        }
        Ok(number)
    };
    for part in selection.split(',') {
        let (start, end) = if let Some((start, end)) = part.split_once('-') {
            (parse(start)?, parse(end)?)
        } else {
            let number = parse(part)?;
            (number, number)
        };
        if end < start {
            return Err("Write ranges in ascending order, for example 2-5.".into());
        }
        for number in start..=end {
            if !seen.insert(number) {
                return Err(format!("Page {number} appears more than once.").into());
            }
            ordered.push(number);
        }
    }
    Ok(ordered)
}

fn inherited_page_values(pdf: &Document, page: ObjectId) -> ConversionResult<Dictionary> {
    let mut values = Dictionary::new();
    let mut seen = HashSet::new();
    let mut current = Some(page);
    while let Some(id) = current {
        if !seen.insert(id) {
            return Err("The PDF page tree contains a cycle.".into());
        }
        let entry = pdf.get_dictionary(id)?;
        for key in [b"Resources".as_slice(), b"MediaBox", b"CropBox", b"Rotate"] {
            if !values.has(key)
                && let Ok(value) = entry.get(key)
            {
                values.set(key, value.clone());
            }
        }
        current = entry.get(b"Parent").and_then(Object::as_reference).ok();
    }
    Ok(values)
}

fn select_pages(pdf: &mut Document, ordered: &[u32]) -> ConversionResult<()> {
    let pages = pdf.get_pages();
    if pages.keys().copied().eq(ordered.iter().copied()) {
        return Ok(());
    }

    let tree_id = pdf.catalog()?.get(b"Pages")?.as_reference()?;
    let retained: HashSet<_> = ordered.iter().copied().collect();
    let removed: Vec<_> = pages
        .keys()
        .copied()
        .filter(|number| !retained.contains(number))
        .collect();
    pdf.delete_pages(&removed);

    let mut kids = Vec::with_capacity(ordered.len());
    for number in ordered {
        let id = pages[number];
        let values = inherited_page_values(pdf, id)?;
        let page = pdf.get_dictionary_mut(id)?;
        for (key, value) in values.iter() {
            page.set(key.clone(), value.clone());
        }
        page.set("Parent", Object::Reference(tree_id));
        kids.push(Object::Reference(id));
    }
    let tree = pdf.get_dictionary_mut(tree_id)?;
    tree.set("Kids", Object::Array(kids));
    tree.set("Count", i64::try_from(ordered.len())?);

    let catalog = pdf.catalog_mut()?;
    catalog.remove(b"PageLabels");
    pdf.prune_objects();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_pages;

    #[test]
    fn selection_preserves_order_and_validates_page_numbers() {
        assert_eq!(parse_pages("4, 1-2", 4).unwrap(), [4, 1, 2]);
        assert_eq!(parse_pages("", 3).unwrap(), [1, 2, 3]);
        for invalid in ["0", "5", "3-1", "1, 1-2", "2,"] {
            assert!(parse_pages(invalid, 4).is_err(), "{invalid}");
        }
    }
}
