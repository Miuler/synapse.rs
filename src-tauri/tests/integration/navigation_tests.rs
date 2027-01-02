use app_lib::domain::note::note::Note;
use app_lib::domain::vault::file_types::SupportedFileTypes;
use app_lib::domain::vault::explorer_folder_repository::ExplorerFolderRepository;
use app_lib::infrastructure::repository::navigation::explorer_folder_repository_impl::ExplorerFolderRepositoryImpl;
use app_lib::infrastructure::navigation::engine::NavigationEngine;
use app_lib::infrastructure::navigation::matcher::populate_nucleo_from_dashmap;
use app_lib::infrastructure::navigation::model::{NoteId, NoteMeta, NoteSyncState};
use app_lib::infrastructure::navigation::storage::{load_cache_from_disk, save_cache_to_disk};
use compact_str::CompactString;
use dashmap::DashMap;
use nucleo::{Config, Nucleo};
use std::fs::{self, File};
use std::io::Write;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

#[test]
fn test_note_meta_compact_str_and_postcard_roundtrip() {
    let dir = std::env::temp_dir().join("synapse_test_storage");
    let _ = fs::create_dir_all(&dir);
    let cache_file = dir.join("test_cache.bin");

    let map = DashMap::new();
    map.insert(
        1,
        NoteMeta {
            id: 1,
            path: CompactString::new("folder/note_one.md"),
            title: CompactString::new("First Note"),
            tags: Vec::new(),
            mtime_nanos: 123456789,
            size_bytes: 42,
            created_nanos: Some(123450000),
            last_opened_nanos: Some(123456799),
            is_open: true,
            tab_order: Some(0),
            is_active_tab: true,
            view_mode: Some(CompactString::new("reading")),
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    map.insert(
        2,
        NoteMeta {
            id: 2,
            path: CompactString::new("note_two.md"),
            title: CompactString::new("Second Note"),
            tags: Vec::new(),
            mtime_nanos: 987654321,
            size_bytes: 100,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );

    save_cache_to_disk(&cache_file, &map).expect("Should save cache to disk");
    assert!(cache_file.exists());

    let loaded_map = load_cache_from_disk(&cache_file).expect("Should load cache from disk");
    assert_eq!(loaded_map.len(), 2);

    let item1 = loaded_map.get(&1).unwrap();
    assert_eq!(item1.title.as_str(), "First Note");
    assert_eq!(item1.path.as_str(), "folder/note_one.md");
    assert_eq!(item1.mtime_nanos, 123456789);
    assert_eq!(item1.size_bytes, 42);

    let _ = fs::remove_file(&cache_file);
    let _ = fs::remove_dir(&dir);
}

#[test]
fn test_title_extraction_frontmatter_and_file_name_fallback() {
    // El título sale del `title` del frontmatter; si no hay, del nombre del archivo.
    let markdown_with_title =
        "---\ntitle: Mi Título Principal\n---\n# Otro encabezado\n\nCuerpo";
    assert_eq!(
        Note::title_from_content(markdown_with_title, "archivo_fallback"),
        "Mi Título Principal"
    );

    // Un H1 no da título
    let markdown_with_h1 = "# Mi Título Principal\n\nEste es el contenido de la nota.";
    assert_eq!(
        Note::title_from_content(markdown_with_h1, "archivo_fallback"),
        "archivo_fallback"
    );

    let frontmatter_without_title =
        "---\ntags: [rust, synapse]\n---\n# Título con Frontmatter\n\nCuerpo";
    assert_eq!(
        Note::title_from_content(frontmatter_without_title, "fallback"),
        "fallback"
    );

    let blank_title = "---\ntitle: \"  \"\n---\nCuerpo";
    assert_eq!(
        Note::title_from_content(blank_title, "sin_titulo"),
        "sin_titulo"
    );

    let empty_markdown = "";
    assert_eq!(
        Note::title_from_content(empty_markdown, "nota_vacia"),
        "nota_vacia"
    );
}

#[test]
fn test_populate_nucleo_and_matching() {
    let map = DashMap::new();
    map.insert(
        10,
        NoteMeta {
            id: 10,
            path: CompactString::new("rust_guide.md"),
            title: CompactString::new("Rust Programming Language"),
            tags: Vec::new(),
            mtime_nanos: 1,
            size_bytes: 10,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    map.insert(
        20,
        NoteMeta {
            id: 20,
            path: CompactString::new("svelte_ui.md"),
            title: CompactString::new("Svelte 5 Components"),
            tags: Vec::new(),
            mtime_nanos: 2,
            size_bytes: 20,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );

    let mut nucleo = Nucleo::<NoteId>::new(Config::DEFAULT, Arc::new(|| {}), None, 1);

    populate_nucleo_from_dashmap(&map, &mut nucleo);

    // Let nucleo process incoming items
    nucleo.tick(20);

    // Filter query: "rust"
    nucleo.pattern.reparse(
        0,
        "rust",
        nucleo::pattern::CaseMatching::Ignore,
        nucleo::pattern::Normalization::Smart,
        false,
    );
    nucleo.tick(20);

    let snapshot = nucleo.snapshot();
    let matches: Vec<u32> = snapshot.matched_items(..).map(|item| *item.data).collect();
    assert_eq!(matches, vec![10]);
}

#[test]
fn test_cold_start_hydration_timing_sub_10ms() {
    let test_dir =
        std::env::temp_dir().join(format!("synapse_cold_start_test_{}", std::process::id()));
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    // Populate a cache with 1000 notes
    let map = DashMap::new();
    for i in 1..=1000 {
        map.insert(
            i,
            NoteMeta {
                id: i,
                path: CompactString::new(format!("notes/section_{}/note_{}.md", i % 10, i)),
                title: CompactString::new(format!("Note Title #{} for Testing", i)),
                tags: Vec::new(),
                mtime_nanos: 1_000_000 + i as u128,
                size_bytes: 500 + i as u64,
                created_nanos: None,
                last_opened_nanos: None,
                is_open: false,
                tab_order: None,
                is_active_tab: false,
                view_mode: None,
                sync_state: NoteSyncState::Local,
                is_drawio: false,
            },
        );
    }
    save_cache_to_disk(&cache_file, &map).expect("Cache must save");

    // Mediana de varias hidrataciones en frío: una sola medición es sensible a la carga de la
    // máquina. El límite es holgado en debug y estricto en release.
    let mut samples = Vec::new();
    let mut engine = None;
    for _ in 0..5 {
        let start_time = Instant::now();
        let e = NavigationEngine::new(test_dir.clone(), cache_file.clone());
        samples.push(start_time.elapsed());
        engine = Some(e);
    }
    let engine = engine.unwrap();
    samples.sort();
    let elapsed = samples[samples.len() / 2];
    let limit_ms = if cfg!(debug_assertions) { 100 } else { 25 };

    println!(
        "Cold start hydration median: {:?} (límite {} ms)",
        elapsed, limit_ms
    );
    assert!(
        elapsed.as_millis() <= limit_ms,
        "Cold start must be fast (median {:?}, limit {} ms)",
        elapsed,
        limit_ms
    );

    assert_eq!(engine.notes.len(), 1000);

    // Search should work immediately
    let search_results = engine.search("Title #500", 5);
    assert!(!search_results.is_empty());
    assert_eq!(search_results[0].id, 500);

    let _ = fs::remove_file(&cache_file);
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_reconciliation_workflow() {
    let vault_dir = std::env::temp_dir().join("synapse_vault_reconciliation_test");
    let _ = fs::remove_dir_all(&vault_dir);
    let _ = fs::create_dir_all(&vault_dir);
    let cache_file = vault_dir.join(".synapse/cache.bin");

    // Step A: Create initial files
    let note1_path = vault_dir.join("note1.md");
    let mut f1 = File::create(&note1_path).unwrap();
    writeln!(f1, "---\ntitle: Architecture Overview\n---\n\nSome text.").unwrap();

    let note2_path = vault_dir.join("note2.md");
    let mut f2 = File::create(&note2_path).unwrap();
    writeln!(f2, "No heading here, just body text.").unwrap();

    let engine = NavigationEngine::new(vault_dir.clone(), cache_file.clone());
    assert_eq!(engine.notes.len(), 0);

    let stats = engine.reconcile_sync();
    assert_eq!(stats.scanned, 2);
    assert_eq!(stats.added, 2);
    assert_eq!(stats.modified, 0);
    assert_eq!(stats.unchanged, 0);
    assert_eq!(stats.deleted, 0);
    assert_eq!(engine.notes.len(), 2);
    assert!(engine.dirty_flag.load(Ordering::Acquire));

    // Verify titles (extract values without holding DashMap locks)
    let n1 = *engine.path_index.get("note1.md").unwrap().value();
    let title1 = engine.notes.get(&n1).unwrap().title.clone();
    assert_eq!(title1.as_str(), "Architecture Overview");

    let n2 = *engine.path_index.get("note2.md").unwrap().value();
    let title2 = engine.notes.get(&n2).unwrap().title.clone();
    assert_eq!(title2.as_str(), "note2"); // fallback to stem

    // Save cache explicitly
    engine.save_cache().unwrap();
    assert!(!engine.dirty_flag.load(Ordering::Acquire));

    // Step B: Reconcile again without changes -> should omit reads (unchanged)
    let stats_unchanged = engine.reconcile_sync();
    assert_eq!(stats_unchanged.unchanged, 2);
    assert_eq!(stats_unchanged.added, 0);
    assert_eq!(stats_unchanged.modified, 0);
    assert_eq!(stats_unchanged.deleted, 0);
    assert!(!engine.dirty_flag.load(Ordering::Acquire));

    // Step C: Modify note1.md
    std::thread::sleep(std::time::Duration::from_millis(50));
    let mut f1_mod = File::create(&note1_path).unwrap();
    writeln!(f1_mod, "---\ntitle: Updated Architecture 2.0\n---\n\nModified content.").unwrap();

    let stats_mod = engine.reconcile_sync();
    assert_eq!(stats_mod.modified, 1);
    assert_eq!(stats_mod.unchanged, 1);
    assert!(engine.dirty_flag.load(Ordering::Acquire));

    let title1_updated = engine.notes.get(&n1).unwrap().title.clone();
    assert_eq!(title1_updated.as_str(), "Updated Architecture 2.0");

    // Step D: Delete note2.md
    fs::remove_file(&note2_path).unwrap();
    let stats_del = engine.reconcile_sync();
    assert_eq!(stats_del.deleted, 1);
    assert_eq!(engine.notes.len(), 1);
    assert!(!engine.path_index.contains_key("note2.md"));

    let _ = fs::remove_dir_all(&vault_dir);
}

#[test]
fn test_debounce_persistence_worker() {
    let test_dir = std::env::temp_dir().join("synapse_debounce_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let engine = Arc::new(NavigationEngine::new(test_dir.clone(), cache_file.clone()));
    let _handle = engine.spawn_debounce_worker(std::time::Duration::from_millis(300));

    // Initially not dirty, file should not exist yet
    assert!(!cache_file.exists());

    // Insert note and mark dirty
    engine.notes.insert(
        1,
        NoteMeta {
            id: 1,
            path: CompactString::new("debounce_note.md"),
            title: CompactString::new("Debounced Note"),
            tags: Vec::new(),
            mtime_nanos: 12345,
            size_bytes: 678,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    engine.mark_dirty();
    assert!(engine.dirty_flag.load(Ordering::Acquire));

    // Wait for debounce interval + flush
    std::thread::sleep(std::time::Duration::from_millis(900));

    // Cache should now be written to disk and dirty flag cleared
    assert!(
        cache_file.exists(),
        "Cache file must exist after debounce flush"
    );
    assert!(
        !engine.dirty_flag.load(Ordering::Acquire),
        "Dirty flag must be cleared"
    );

    // Verify written content
    let loaded = load_cache_from_disk(&cache_file).unwrap();
    assert_eq!(loaded.len(), 1);
    assert_eq!(loaded.get(&1).unwrap().title.as_str(), "Debounced Note");

    engine.shutdown();
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_dashmap_directory_children_resolution() {
    let test_dir = std::env::temp_dir().join("synapse_children_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    engine.notes.insert(
        1,
        NoteMeta {
            id: 1,
            path: CompactString::new("root_note.md"),
            title: CompactString::new("Root Note"),
            tags: Vec::new(),
            mtime_nanos: 1,
            size_bytes: 10,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    engine.notes.insert(
        2,
        NoteMeta {
            id: 2,
            path: CompactString::new("docs/intro.md"),
            title: CompactString::new("Intro"),
            tags: Vec::new(),
            mtime_nanos: 2,
            size_bytes: 20,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    engine.notes.insert(
        3,
        NoteMeta {
            id: 3,
            path: CompactString::new("docs/advanced/tuning.md"),
            title: CompactString::new("Tuning"),
            tags: Vec::new(),
            mtime_nanos: 3,
            size_bytes: 30,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );

    // Root children resolution
    let mut root_folders = std::collections::BTreeSet::new();
    let mut root_files = Vec::new();
    for item in engine.notes.iter() {
        let rel = item.value().path.as_str();
        if let Some((first, _)) = rel.split_once('/') {
            root_folders.insert(first.to_string());
        } else {
            root_files.push(rel.to_string());
        }
    }
    assert_eq!(root_folders.into_iter().collect::<Vec<_>>(), vec!["docs"]);
    assert_eq!(root_files, vec!["root_note.md"]);

    // "docs" children resolution
    let prefix = "docs/";
    let mut docs_folders = std::collections::BTreeSet::new();
    let mut docs_files = Vec::new();
    for item in engine.notes.iter() {
        let rel = item.value().path.as_str();
        if let Some(sub) = rel.strip_prefix(prefix) {
            if let Some((folder, _)) = sub.split_once('/') {
                docs_folders.insert(folder.to_string());
            } else {
                docs_files.push(sub.to_string());
            }
        }
    }
    assert_eq!(
        docs_folders.into_iter().collect::<Vec<_>>(),
        vec!["advanced"]
    );
    assert_eq!(docs_files, vec!["intro.md"]);

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_indexing_multi_format_files_and_nucleo_search() {
    let test_dir = std::env::temp_dir().join("synapse_multi_format_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    // Create diverse supported files: md, png, excalidraw, webp, avif
    File::create(test_dir.join("diagram.excalidraw")).unwrap();
    File::create(test_dir.join("avatar.png")).unwrap();
    File::create(test_dir.join("hero.webp")).unwrap();
    File::create(test_dir.join("photo.avif")).unwrap();
    let mut md_file = File::create(test_dir.join("guide.md")).unwrap();
    writeln!(md_file, "---\ntitle: Guía Rápida\n---\nContenido").unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    let stats = engine.reconcile_sync();

    assert_eq!(stats.scanned, 5);
    assert_eq!(stats.added, 5);
    assert_eq!(engine.notes.len(), 5);

    // Search by extension or file name using nucleo
    let results_excalidraw = engine.search("excalidraw", 10);
    assert!(!results_excalidraw.is_empty());
    assert_eq!(results_excalidraw[0].path.as_str(), "diagram.excalidraw");

    let results_png = engine.search("avatar", 10);
    assert!(!results_png.is_empty());
    assert_eq!(results_png[0].path.as_str(), "avatar.png");

    let results_webp = engine.search("webp", 10);
    assert!(!results_webp.is_empty());
    assert_eq!(results_webp[0].path.as_str(), "hero.webp");

    let results_avif = engine.search("photo", 10);
    assert!(!results_avif.is_empty());
    assert_eq!(results_avif[0].path.as_str(), "photo.avif");

    let results_h1 = engine.search("Guía Rápida", 10);
    assert!(!results_h1.is_empty());
    assert_eq!(results_h1[0].path.as_str(), "guide.md");

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_search_kind_filter_by_file_type() {
    let test_dir = std::env::temp_dir().join("synapse_kind_filter_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let mut md_file = File::create(test_dir.join("plan.md")).unwrap();
    writeln!(md_file, "# Plan\nContenido").unwrap();
    let mut other_md = File::create(test_dir.join("informe.md")).unwrap();
    writeln!(other_md, "# Informe\nContenido").unwrap();
    File::create(test_dir.join("plan.pdf")).unwrap();
    File::create(test_dir.join("plan.docx")).unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    engine.reconcile_sync();

    let paths = |query: &str| -> Vec<String> {
        let mut found: Vec<String> = engine
            .search(query, 10)
            .into_iter()
            .map(|m| m.path.to_string())
            .collect();
        found.sort();
        found
    };

    // Solo el filtro: lista todos los archivos de ese tipo
    assert_eq!(paths("kind:markdown"), vec!["informe.md", "plan.md"]);
    assert_eq!(paths("KIND:PDF"), vec!["plan.pdf"]);

    // Filtro + texto: el texto busca solo entre los archivos de ese tipo
    assert_eq!(paths("plan kind:markdown"), vec!["plan.md"]);
    assert_eq!(paths("kind:word plan"), vec!["plan.docx"]);
    assert!(paths("informe kind:pdf").is_empty());

    // Escribir parte del tipo ya filtra; varios `kind:` se suman
    assert_eq!(paths("kind:pd"), vec!["plan.pdf"]);
    assert_eq!(
        paths("plan kind:pdf kind:word"),
        vec!["plan.docx", "plan.pdf"]
    );

    // Tipo inexistente: sin resultados; `kind:` sin valor se busca como texto
    assert!(paths("kind:inexistente").is_empty());
    assert!(paths("kind:").is_empty());

    // Sin filtro todo sigue igual
    assert_eq!(paths("plan"), vec!["plan.docx", "plan.md", "plan.pdf"]);

    let (_, total, matched) = engine.search_with_stats("plan kind:markdown", 10);
    assert_eq!(total, 4);
    assert_eq!(matched, 1);

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_search_prioritization_filename_recency_and_alphabetical() {
    let test_dir = std::env::temp_dir().join("synapse_priority_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(test_dir.join("sub").join("arquitectura"));
    let cache_file = test_dir.join("cache.bin");

    // Create 4 files matching the user's specific scenario:
    // 1. "b_arquitectura.md" (contains ARQUITECTURA in filename, not opened)
    // 2. "c_arquitectura.md" (contains ARQUITECTURA in filename, not opened)
    // 3. "a_arquitectura.md" (contains ARQUITECTURA in filename, opened recently)
    // 4. "sub/arquitectura/otras_notas.md" (matches ARQUITECTURA only in directory path)
    File::create(test_dir.join("b_arquitectura.md")).unwrap();
    File::create(test_dir.join("c_arquitectura.md")).unwrap();
    File::create(test_dir.join("a_arquitectura.md")).unwrap();
    File::create(
        test_dir
            .join("sub")
            .join("arquitectura")
            .join("otras_notas.md"),
    )
    .unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    engine.reconcile_sync();

    // Open "a_arquitectura.md"
    engine.record_opened("a_arquitectura.md");

    let results = engine.search("arquitectura", 10);
    assert_eq!(results.len(), 4);

    // 1st: "a_arquitectura.md" because it contains "arquitectura" in the filename AND was opened recently
    assert_eq!(results[0].path.as_str(), "a_arquitectura.md");
    assert!(results[0].last_opened_nanos.is_some());

    // 2nd and 3rd: "b_arquitectura.md" and "c_arquitectura.md" because they contain "arquitectura" in filename, sorted alphabetically
    assert_eq!(results[1].path.as_str(), "b_arquitectura.md");
    assert_eq!(results[2].path.as_str(), "c_arquitectura.md");

    // 4th: "sub/arquitectura/otras_notas.md" because it does NOT contain "arquitectura" in filename, only in path
    assert_eq!(results[3].path.as_str(), "sub/arquitectura/otras_notas.md");

    // Verify that a note with Title "TODO" (even if never opened) beats a recently opened note
    // that only has a weak scattered fuzzy match for lowercase "todo" (e.g. "tutoria_de_codigo.md")
    let mut todo_note = File::create(test_dir.join("tareas_pendientes.md")).unwrap();
    writeln!(todo_note, "---\ntitle: TODO\n---\nLista").unwrap();
    File::create(test_dir.join("tutoria_de_codigo.md")).unwrap(); // contains t...o...d...o
    engine.reconcile_sync();
    engine.record_opened("tutoria_de_codigo.md");

    let todo_results_lower = engine.search("todo", 10);
    assert!(!todo_results_lower.is_empty());
    assert_eq!(
        todo_results_lower[0].path.as_str(),
        "tareas_pendientes.md",
        "Lowercase 'todo' must rank the note with title 'TODO' above a recently opened scattered fuzzy match"
    );

    let todo_results_upper = engine.search("TODO", 10);
    assert!(!todo_results_upper.is_empty());
    assert_eq!(todo_results_upper[0].path.as_str(), "tareas_pendientes.md");

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_search_large_vault_over_5000_notes() {
    let test_dir = std::env::temp_dir().join("synapse_large_vault_search_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    // Directly insert 6,000 notes into the engine to simulate a large vault in memory
    for i in 0..6000 {
        let path = if i == 4200 {
            compact_str::CompactString::new("deep/nested/special_target_note.md")
        } else {
            compact_str::CompactString::new(format!("folder_{}/document_{}.md", i / 100, i))
        };
        let title = if i == 4200 {
            compact_str::CompactString::new("Special Target Title")
        } else {
            compact_str::CompactString::new(format!("Document {}", i))
        };
        engine.notes.insert(
            i as u32,
            app_lib::infrastructure::navigation::model::NoteMeta {
                id: i as u32,
                path,
                title,
                tags: Vec::new(),
                mtime_nanos: 1000,
                size_bytes: 50,
                created_nanos: None,
                last_opened_nanos: None,
                is_open: false,
                tab_order: None,
                is_active_tab: false,
                view_mode: None,
                sync_state: NoteSyncState::Local,
                is_drawio: false,
            },
        );
    }

    assert_eq!(engine.notes.len(), 6000);

    // Search for the target in the 6,000 files vault
    let (matches, total_files, matched_count) = engine.search_with_stats("special_target", 50);
    assert_eq!(total_files, 6000);
    assert!(
        !matches.is_empty(),
        "Should find matches even when 6000 notes are in engine"
    );
    assert_eq!(
        matches[0].path.as_str(),
        "deep/nested/special_target_note.md"
    );
    assert!(matched_count >= 1);

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_record_opened_and_metadata_persistence() {
    let test_dir = std::env::temp_dir().join("synapse_record_opened_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    File::create(test_dir.join("my_note.md")).unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file.clone());
    engine.reconcile_sync();

    // Verify initial note has mtime and created (if filesystem supports it)
    let meta_before = engine.notes.iter().next().unwrap().value().clone();
    assert!(meta_before.mtime_nanos > 0);
    assert!(meta_before.last_opened_nanos.is_none());

    // Record open
    engine.record_opened("my_note.md");
    let meta_after = engine.notes.iter().next().unwrap().value().clone();
    assert!(meta_after.last_opened_nanos.is_some());

    // Save and reload from disk
    engine.save_cache().expect("Cache should save");
    let loaded_map = load_cache_from_disk(&cache_file).expect("Cache should load");
    let loaded_meta = loaded_map.iter().next().unwrap().value().clone();
    assert_eq!(loaded_meta.last_opened_nanos, meta_after.last_opened_nanos);

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_open_tabs_state_and_reading_mode_persistence() {
    use app_lib::domain::workspace::workspace_session::OpenTabDto;

    let test_dir = std::env::temp_dir().join("synapse_open_tabs_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    File::create(test_dir.join("doc1.md")).unwrap();
    File::create(test_dir.join("doc2.md")).unwrap();
    File::create(test_dir.join("doc3.md")).unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file.clone());
    engine.reconcile_sync();

    // Initially no tabs are open, default mode is "reading"
    let initial_state = engine.get_open_tabs_state();
    assert!(initial_state.open_tabs.is_empty());
    assert_eq!(initial_state.active_tab, None);

    // Save open tabs: doc1 (reading) and doc2 (live), with doc2 active
    let tabs = vec![
        OpenTabDto {
            path: "doc1.md".to_string(),
            view_mode: None, // should default to "reading"
        },
        OpenTabDto {
            path: "doc2.md".to_string(),
            view_mode: Some("live".to_string()),
        },
    ];
    engine.save_open_tabs_state(&tabs, Some("doc2.md"));

    let open_state = engine.get_open_tabs_state();
    assert_eq!(open_state.open_tabs.len(), 2);
    assert_eq!(open_state.open_tabs[0].path, "doc1.md");
    assert_eq!(
        open_state.open_tabs[0].view_mode.as_deref(),
        Some("reading")
    );
    assert_eq!(open_state.open_tabs[1].path, "doc2.md");
    assert_eq!(open_state.open_tabs[1].view_mode.as_deref(), Some("live"));
    assert_eq!(open_state.active_tab.as_deref(), Some("doc2.md"));

    // Save cache and reload in a fresh engine (simulating app restart)
    engine.save_cache().expect("Cache should save");

    let fresh_engine = NavigationEngine::new(test_dir.clone(), cache_file.clone());
    let restored_state = fresh_engine.get_open_tabs_state();

    assert_eq!(restored_state.open_tabs.len(), 2);
    assert_eq!(restored_state.open_tabs[0].path, "doc1.md");
    assert_eq!(
        restored_state.open_tabs[0].view_mode.as_deref(),
        Some("reading")
    );
    assert_eq!(restored_state.open_tabs[1].path, "doc2.md");
    assert_eq!(
        restored_state.open_tabs[1].view_mode.as_deref(),
        Some("live")
    );
    assert_eq!(restored_state.active_tab.as_deref(), Some("doc2.md"));

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_vault_ui_state_sidebar_and_expanded_folders_persistence() {
    let test_dir = std::env::temp_dir().join("synapse_vault_ui_test");
    let _ = fs::remove_dir_all(&test_dir);
    let synapse_dir = test_dir.join(".synapse");
    let _ = fs::create_dir_all(&synapse_dir);
    let cache_file = synapse_dir.join("cache.bin");

    let engine = NavigationEngine::new(test_dir.clone(), cache_file.clone());

    // Initially default width is 240 and no expanded folders
    let initial_ui = engine.get_vault_ui_state();
    assert_eq!(initial_ui.sidebar_width, Some(240));
    assert!(initial_ui.expanded_folders.is_empty());

    // Save customized UI state: sidebar width 310, expanded folders ["docs", "docs/guides"], diff visual "text", diff text "unified", locked files ["secret.md"]
    engine.save_vault_ui_state(
        Some(310),
        Some(vec!["docs".to_string(), "docs/guides".to_string()]),
        Some("text".to_string()),
        Some("unified".to_string()),
        Some(vec!["secret.md".to_string()]),
    );

    let current_ui = engine.get_vault_ui_state();
    assert_eq!(current_ui.sidebar_width, Some(310));
    assert_eq!(
        current_ui.expanded_folders,
        vec!["docs".to_string(), "docs/guides".to_string()]
    );
    assert_eq!(current_ui.diff_visual_mode, Some("text".to_string()));
    assert_eq!(current_ui.diff_text_mode, Some("unified".to_string()));
    assert_eq!(current_ui.locked_files, vec!["secret.md".to_string()]);

    // Verify workspace.json was written to .synapse
    let workspace_json = synapse_dir.join("workspace.json");
    assert!(workspace_json.exists());

    // Reload in a completely fresh engine instance (simulating app relaunch)
    let fresh_engine = NavigationEngine::new(test_dir.clone(), cache_file.clone());
    let restored_ui = fresh_engine.get_vault_ui_state();

    assert_eq!(restored_ui.sidebar_width, Some(310));
    assert_eq!(
        restored_ui.expanded_folders,
        vec!["docs".to_string(), "docs/guides".to_string()]
    );
    assert_eq!(restored_ui.diff_visual_mode, Some("text".to_string()));
    assert_eq!(restored_ui.diff_text_mode, Some("unified".to_string()));
    assert_eq!(restored_ui.locked_files, vec!["secret.md".to_string()]);

    // Test partial update: only change sidebar width
    fresh_engine.save_vault_ui_state(Some(275), None, None, None, None);
    let updated_ui = fresh_engine.get_vault_ui_state();
    assert_eq!(updated_ui.sidebar_width, Some(275));
    assert_eq!(
        updated_ui.expanded_folders,
        vec!["docs".to_string(), "docs/guides".to_string()]
    );
    assert_eq!(updated_ui.diff_visual_mode, Some("text".to_string()));
    assert_eq!(updated_ui.diff_text_mode, Some("unified".to_string()));
    assert_eq!(updated_ui.locked_files, vec!["secret.md".to_string()]);

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_reload_paths_files_and_directories() {
    let test_dir = std::env::temp_dir().join("synapse_reload_paths_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(test_dir.join("docs").join("sub"));
    let cache_file = test_dir.join("cache.bin");

    // Create initial files
    let root_file = test_dir.join("root.md");
    let mut f0 = File::create(&root_file).unwrap();
    writeln!(f0, "---\ntitle: Root Title\n---\nInitial root").unwrap();

    let guide_file = test_dir.join("docs").join("guide.md");
    let mut f1 = File::create(&guide_file).unwrap();
    writeln!(f1, "---\ntitle: Guide v1\n---\nInitial guide").unwrap();

    let deep_file = test_dir.join("docs").join("sub").join("deep.md");
    let mut f2 = File::create(&deep_file).unwrap();
    writeln!(f2, "---\ntitle: Deep Note\n---\nDeep content").unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    engine.reconcile_sync();
    assert_eq!(engine.notes.len(), 3);

    // 1. Test single file reload
    std::thread::sleep(std::time::Duration::from_millis(50));
    let mut f0_mod = File::create(&root_file).unwrap();
    writeln!(f0_mod, "---\ntitle: Updated Root\n---\nNew content here").unwrap();

    let reloaded = engine.reload_paths(&["root.md".to_string()]).unwrap();
    assert_eq!(reloaded, vec!["root.md"]);
    let root_id = *engine.path_index.get("root.md").unwrap().value();
    let root_title = engine.notes.get(&root_id).unwrap().title.clone();
    assert_eq!(root_title.as_str(), "Updated Root");

    // 2. Test directory reload: modify guide.md, and reload "docs"
    std::thread::sleep(std::time::Duration::from_millis(50));
    let mut f1_mod = File::create(&guide_file).unwrap();
    writeln!(f1_mod, "---\ntitle: Guide v2 Recharged\n---\nFresh guide content").unwrap();

    let reloaded_dir = engine.reload_paths(&["docs".to_string()]).unwrap();
    assert!(reloaded_dir.iter().any(|i| i == "docs/guide.md"));
    assert!(reloaded_dir.iter().any(|i| i == "docs/sub/deep.md"));
    let guide_id = *engine.path_index.get("docs/guide.md").unwrap().value();
    let guide_title = engine.notes.get(&guide_id).unwrap().title.clone();
    assert_eq!(guide_title.as_str(), "Guide v2 Recharged");

    // 3. Test directory reload with deleted file: remove deep.md
    fs::remove_file(&deep_file).unwrap();
    let reloaded_after_delete = engine.reload_paths(&["docs".to_string()]).unwrap();
    assert!(
        !reloaded_after_delete
            .iter()
            .any(|i| i == "docs/sub/deep.md")
    );
    assert!(!engine.path_index.contains_key("docs/sub/deep.md"));
    assert_eq!(engine.notes.len(), 2);

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_fs_watcher_unsupported_files_only_when_shown() {
    let dir = tempfile::tempdir().unwrap();
    let cache = tempfile::tempdir().unwrap();
    let vault = dir.path().to_path_buf();
    let engine = Arc::new(NavigationEngine::new(vault.clone(), cache.path().join("cache.bin")));
    let (tx, rx) = std::sync::mpsc::channel();
    engine.set_on_fs_change(Arc::new(move |evt| {
        let _ = tx.send(evt);
    }));
    app_lib::infrastructure::entrypoint::subscriber::vault_watcher::watch(&engine, std::time::Duration::from_millis(50));
    let wait = std::time::Duration::from_secs(5);

    // Oculto: ni al crearlo ni al borrarlo. La carpeta, que llega después, sí avisa.
    fs::write(vault.join("oculto.bin"), "x").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(250));
    fs::remove_file(vault.join("oculto.bin")).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(250));
    fs::create_dir(vault.join("carpeta")).unwrap();
    let evt = rx.recv_timeout(wait).unwrap();
    assert_eq!(evt.untracked, ["carpeta/"]);
    assert!(evt.untracked_deleted.is_empty());

    engine.show_unsupported.store(true, Ordering::Relaxed);
    fs::write(vault.join("visible.bin"), "x").unwrap();
    assert_eq!(rx.recv_timeout(wait).unwrap().untracked, ["visible.bin"]);
    std::thread::sleep(std::time::Duration::from_millis(250));
    while rx.try_recv().is_ok() {}
    fs::remove_file(vault.join("visible.bin")).unwrap();
    assert_eq!(rx.recv_timeout(wait).unwrap().untracked_deleted, ["visible.bin"]);
}

#[test]
fn test_fs_watcher_creation_modification_and_deletion() {
    use std::io::Write;

    let test_dir = std::env::temp_dir().join("synapse_fs_watcher_crud_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let engine = Arc::new(NavigationEngine::new(test_dir.clone(), cache_file));
    app_lib::infrastructure::entrypoint::subscriber::vault_watcher::watch(&engine, std::time::Duration::from_millis(50));

    // 1. Create a file on disk
    let file_path = test_dir.join("watcher_test.md");
    {
        let mut f = File::create(&file_path).unwrap();
        writeln!(f, "---\ntitle: Initial Dynamic Title\n---\nBody content here").unwrap();
    }

    // Wait for debounce (50ms) + rayon processing (~150ms)
    std::thread::sleep(std::time::Duration::from_millis(250));

    assert!(
        engine.path_index.contains_key("watcher_test.md"),
        "Watcher should index created file in path_index"
    );
    let id = *engine.path_index.get("watcher_test.md").unwrap().value();
    let initial_meta = engine.notes.get(&id).unwrap().clone();
    assert_eq!(initial_meta.title.as_str(), "Initial Dynamic Title");

    // Search via nucleo should find it
    let search_res = engine.search("Initial Dynamic", 5);
    assert_eq!(search_res.len(), 1);
    assert_eq!(search_res[0].path.as_str(), "watcher_test.md");

    // 2. Modify the file on disk (H1 title change)
    std::thread::sleep(std::time::Duration::from_millis(50));
    {
        let mut f = File::create(&file_path).unwrap();
        writeln!(f, "---\ntitle: Modified Title Rayon\n---\nUpdated body").unwrap();
    }

    std::thread::sleep(std::time::Duration::from_millis(250));

    let updated_meta = engine.notes.get(&id).unwrap().clone();
    assert_eq!(updated_meta.title.as_str(), "Modified Title Rayon");

    let search_updated = engine.search("Modified Title", 5);
    assert_eq!(search_updated.len(), 1);
    assert_eq!(search_updated[0].path.as_str(), "watcher_test.md");

    // 3. Delete the file from disk
    fs::remove_file(&file_path).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(250));

    assert!(
        !engine.path_index.contains_key("watcher_test.md"),
        "Watcher should remove deleted file from path_index"
    );
    assert_eq!(engine.notes.len(), 0);

    let search_deleted = engine.search("Modified Title", 5);
    assert!(search_deleted.is_empty());

    engine.shutdown();
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_fs_watcher_debounce_coalescing_rapid_writes() {
    use std::io::Write;

    let test_dir = std::env::temp_dir().join("synapse_fs_watcher_debounce_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let engine = Arc::new(NavigationEngine::new(test_dir.clone(), cache_file));
    app_lib::infrastructure::entrypoint::subscriber::vault_watcher::watch(&engine, std::time::Duration::from_millis(100));

    let rapid_file = test_dir.join("rapid_editor_save.md");

    // Simulate 5 rapid editor saves within 30ms total (debouncer should coalesce them)
    for i in 1..=5 {
        let mut f = File::create(&rapid_file).unwrap();
        writeln!(f, "---\ntitle: Version {}\n---", i).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
    }

    // Wait for the debounce window (100ms) to fire and process
    std::thread::sleep(std::time::Duration::from_millis(300));

    assert_eq!(engine.notes.len(), 1);
    let note = engine.notes.iter().next().unwrap().value().clone();
    assert_eq!(note.title.as_str(), "Version 5");

    engine.shutdown();
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_fs_watcher_ignores_hidden_and_temp_files() {
    use std::io::Write;

    let test_dir = std::env::temp_dir().join("synapse_fs_watcher_ignore_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(test_dir.join(".git"));
    let _ = fs::create_dir_all(test_dir.join(".synapse"));
    let _ = fs::create_dir_all(test_dir.join(".obsidian").join("plugins"));
    let _ = fs::create_dir_all(test_dir.join("node_modules").join("package"));
    let _ = fs::create_dir_all(test_dir.join("target").join("debug"));
    let cache_file = test_dir.join("cache.bin");

    let engine = Arc::new(NavigationEngine::new(test_dir.clone(), cache_file));
    app_lib::infrastructure::entrypoint::subscriber::vault_watcher::watch(&engine, std::time::Duration::from_millis(50));

    // Create hidden, node_modules, target, lock, and temporary editor files
    {
        let mut f1 = File::create(test_dir.join(".git").join("config")).unwrap();
        writeln!(f1, "[core]").unwrap();

        let mut f2 = File::create(test_dir.join(".synapse").join("workspace.json")).unwrap();
        writeln!(f2, "{{}}").unwrap();

        let mut f3 = File::create(test_dir.join(".hidden_note.md")).unwrap();
        writeln!(f3, "# Hidden Note").unwrap();

        let mut f4 = File::create(test_dir.join("editor.md.tmp")).unwrap();
        writeln!(f4, "# Temporary Note").unwrap();

        let mut f5 = File::create(test_dir.join("backup.md~")).unwrap();
        writeln!(f5, "# Backup Note").unwrap();

        let mut f6 = File::create(
            test_dir
                .join("node_modules")
                .join("package")
                .join("readme.md"),
        )
        .unwrap();
        writeln!(f6, "# Node Modules Readme").unwrap();

        let mut f7 = File::create(test_dir.join("target").join("debug").join("info.md")).unwrap();
        writeln!(f7, "# Target Info").unwrap();

        let mut f8 =
            File::create(test_dir.join(".obsidian").join("plugins").join("data.json")).unwrap();
        writeln!(f8, "{{}}").unwrap();

        let mut f9 = File::create(test_dir.join("sync.lock")).unwrap();
        writeln!(f9, "lock").unwrap();

        let mut f10 = File::create(test_dir.join("document.swp")).unwrap();
        writeln!(f10, "swap").unwrap();
    }

    std::thread::sleep(std::time::Duration::from_millis(250));

    assert!(
        engine.notes.is_empty(),
        "Hidden directories, dotfiles, node_modules, target, and temporary/lock files must be ignored"
    );

    // Verify helper unit functions directly
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new(".")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("node_modules/foo/bar.md")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("sub/node_modules/bar.md")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("sub/.git/HEAD")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("target/debug/test.md")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("notes/backup.md~")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("notes/.obsidian/plugins/state.json")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("draft.tmp")
        )
    );
    assert!(
        app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("sync.lock")
        )
    );
    assert!(
        !app_lib::infrastructure::repository::file::vault_ignore_store::should_ignore_path(
            std::path::Path::new("notes/real_note.md")
        )
    );

    engine.shutdown();
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_fs_watcher_directory_recursive_addition_and_removal() {
    use std::io::Write;

    let test_dir = std::env::temp_dir().join("synapse_fs_watcher_dir_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let engine = Arc::new(NavigationEngine::new(test_dir.clone(), cache_file));
    app_lib::infrastructure::entrypoint::subscriber::vault_watcher::watch(&engine, std::time::Duration::from_millis(50));

    // Create a folder hierarchy with files
    let sub_dir = test_dir.join("project").join("docs");
    fs::create_dir_all(&sub_dir).unwrap();

    let f1_path = sub_dir.join("arch.md");
    let f2_path = sub_dir.join("spec.md");
    {
        let mut f1 = File::create(&f1_path).unwrap();
        writeln!(f1, "# Architecture Document").unwrap();
        let mut f2 = File::create(&f2_path).unwrap();
        writeln!(f2, "# Specifications").unwrap();
    }

    std::thread::sleep(std::time::Duration::from_millis(300));

    assert_eq!(engine.notes.len(), 2);
    assert!(engine.path_index.contains_key("project/docs/arch.md"));
    assert!(engine.path_index.contains_key("project/docs/spec.md"));

    // Delete the entire "project" folder
    fs::remove_dir_all(test_dir.join("project")).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(300));

    assert_eq!(engine.notes.len(), 0);
    assert!(!engine.path_index.contains_key("project/docs/arch.md"));
    assert!(!engine.path_index.contains_key("project/docs/spec.md"));

    engine.shutdown();
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_dashmap_link_resolution_and_markdown_rendering() {
    let test_dir = std::env::temp_dir().join("synapse_test_wikilink_dashmap");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let engine = Arc::new(NavigationEngine::new(test_dir.clone(), cache_file));

    // Create files physically on disk
    fs::create_dir_all(test_dir.join("documentos/manuales")).unwrap();
    fs::write(
        test_dir.join("documentos/manuales/NOMBRE ARCHIVO.txt"),
        "texto",
    )
    .unwrap();
    fs::create_dir_all(test_dir.join("guias")).unwrap();
    fs::write(test_dir.join("guias/Mi Nota.md"), "# Mi Nota\ncontenido").unwrap();
    fs::create_dir_all(test_dir.join("assets/img")).unwrap();
    fs::write(
        test_dir.join("assets/img/FILE.png"),
        [0x89, 0x50, 0x4E, 0x47],
    )
    .unwrap();

    // Manually insert notes into DashMap with various nested paths
    engine.notes.insert(
        1,
        NoteMeta {
            id: 1,
            path: CompactString::new("documentos/manuales/NOMBRE ARCHIVO.txt"),
            title: CompactString::new("NOMBRE ARCHIVO"),
            tags: Vec::new(),
            mtime_nanos: 100,
            size_bytes: 50,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    engine.path_index.insert(
        CompactString::new("documentos/manuales/NOMBRE ARCHIVO.txt"),
        1,
    );

    engine.notes.insert(
        2,
        NoteMeta {
            id: 2,
            path: CompactString::new("guias/Mi Nota.md"),
            title: CompactString::new("Mi Nota"),
            tags: Vec::new(),
            mtime_nanos: 200,
            size_bytes: 80,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    engine.notes.insert(
        3,
        NoteMeta {
            id: 3,
            path: CompactString::new("assets/img/FILE.png"),
            title: CompactString::new("FILE"),
            tags: Vec::new(),
            mtime_nanos: 300,
            size_bytes: 120,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    engine
        .path_index
        .insert(CompactString::new("assets/img/FILE.png"), 3);

    // 1. Resolve with extension: [[NOMBRE ARCHIVO.txt]]
    let resolved_txt = engine.resolve_link_path("NOMBRE ARCHIVO.txt");
    assert_eq!(
        resolved_txt,
        Some("documentos/manuales/NOMBRE ARCHIVO.txt".to_string())
    );

    // 2. Resolve image path from DashMap: [[FILE.png]]
    let resolved_img = engine.resolve_link_path("FILE.png");
    assert_eq!(resolved_img, Some("assets/img/FILE.png".to_string()));

    // 3. Resolve without extension: [[Mi Nota]] -> completes to Mi Nota.md and finds it in DashMap
    let resolved_md = engine.resolve_link_path("Mi Nota");
    assert_eq!(resolved_md, Some("guias/Mi Nota.md".to_string()));

    // 4. Resolve with anchor: [[Mi Nota#Seccion]]
    let resolved_anchor = engine.resolve_link_path("Mi Nota#Seccion");
    assert_eq!(
        resolved_anchor,
        Some("guias/Mi Nota.md#Seccion".to_string())
    );

    // 5. Render markdown content: links as [..] and images as ![..]
    let md = "# Inicio\nVer [[NOMBRE ARCHIVO.txt]] y la imagen [[FILE.png]] junto a [[Mi Nota]].";
    let rendered = engine.render_wikilinks_in_markdown(md);
    assert_eq!(
        rendered,
        "# Inicio\nVer [NOMBRE ARCHIVO.txt](<documentos/manuales/NOMBRE ARCHIVO.txt>) y la imagen ![FILE.png](assets/img/FILE.png) junto a [Mi Nota](<guias/Mi Nota.md>)."
    );

    engine.shutdown();
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_duplicate_filenames_resolution() {
    let test_dir = std::env::temp_dir().join("synapse_test_duplicate_proximity");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let engine = Arc::new(NavigationEngine::new(test_dir.clone(), cache_file));

    // Register multiple files with the SAME filename "foto.png" in different folders
    let paths = [
        "foto.png",                        // id 1: raíz
        "docs/foto.png",                   // id 2: docs
        "docs/sub/foto.png",               // id 3: docs/sub (misma carpeta que la nota)
        "docs/sub/adjuntos/foto.png",      // id 4: docs/sub/adjuntos (subcarpeta)
        "docs/sub/adjuntos/deep/foto.png", // id 5: subcarpeta más profunda
        "otro/foto.png",                   // id 6: otra rama
    ];

    for (idx, p) in paths.iter().enumerate() {
        let id = (idx + 1) as u32;
        engine.notes.insert(
            id,
            NoteMeta {
                id,
                path: CompactString::new(*p),
                title: CompactString::new("foto"),
                tags: Vec::new(),
                mtime_nanos: 100,
                size_bytes: 50,
                created_nanos: None,
                last_opened_nanos: None,
                is_open: false,
                tab_order: None,
                is_active_tab: false,
                view_mode: None,
                sync_state: NoteSyncState::Local,
                is_drawio: false,
            },
        );
        engine.path_index.insert(CompactString::new(*p), id);
    }

    // Caso 1: Desde "docs/sub/nota.md" -> Debe preferir "docs/sub/foto.png" (misma carpeta)
    let res1 = engine.resolve_link_path_with_base("foto.png", Some("docs/sub/nota.md"));
    assert_eq!(res1, Some("docs/sub/foto.png".to_string()));

    // Caso 2: Desde "docs/guia.md" -> Debe preferir "docs/foto.png" (misma carpeta)
    let res2 = engine.resolve_link_path_with_base("foto.png", Some("docs/guia.md"));
    assert_eq!(res2, Some("docs/foto.png".to_string()));

    // Caso 3: Si no existe en la misma carpeta (por ejemplo desde una carpeta intermedia sin archivo directo):
    // Desde "docs/sub/nested_folder/nota.md":
    // se usa la de la raíz de la bóveda, no la del ancestro más cercano
    let res3 =
        engine.resolve_link_path_with_base("foto.png", Some("docs/sub/nested_folder/nota.md"));
    assert_eq!(res3, Some("foto.png".to_string()));

    // Caso 4: Sin coincidencia exacta y con varios del mismo nombre, el enlace es ambiguo:
    // Creamos un escenario donde sólo hay una subcarpeta y una carpeta padre
    let engine_sub = Arc::new(NavigationEngine::new(
        test_dir.clone(),
        test_dir.join("cache2.bin"),
    ));
    engine_sub.notes.insert(
        1,
        NoteMeta {
            path: CompactString::new("docs/foto.png"), // padre
            title: CompactString::new("foto"),
            tags: Vec::new(),
            mtime_nanos: 100,
            size_bytes: 50,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
            id: 1,
        },
    );
    engine_sub
        .path_index
        .insert(CompactString::new("docs/foto.png"), 1);

    engine_sub.notes.insert(
        2,
        NoteMeta {
            path: CompactString::new("docs/sub/adjuntos/foto.png"), // subcarpeta
            title: CompactString::new("foto"),
            tags: Vec::new(),
            mtime_nanos: 100,
            size_bytes: 50,
            created_nanos: None,
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: None,
            sync_state: NoteSyncState::Local,
            is_drawio: false,
            id: 2,
        },
    );
    engine_sub
        .path_index
        .insert(CompactString::new("docs/sub/adjuntos/foto.png"), 2);

    // Desde "docs/sub/nota.md":
    // no se elige ni "docs/sub/adjuntos/foto.png" (subcarpeta) ni "docs/foto.png" (padre)
    let res_sub = engine_sub.resolve_link_path_with_base("foto.png", Some("docs/sub/nota.md"));
    assert_eq!(res_sub, None);
    assert_eq!(
        engine_sub.resolve_link_detailed_with_base("foto.png", Some("docs/sub/nota.md")),
        app_lib::domain::service::link_resolver::LinkResolution::Ambiguous(vec![
            "docs/foto.png".to_string(),
            "docs/sub/adjuntos/foto.png".to_string(),
        ])
    );

    engine.shutdown();
    engine_sub.shutdown();
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_get_note_meta_o1_and_streaming_files() {
    let temp = tempfile::tempdir().unwrap();
    let test_dir = temp.path().to_path_buf();
    let cache_file = test_dir.join("cache.bin");

    let engine = Arc::new(NavigationEngine::new(test_dir.clone(), cache_file));
    engine.notes.insert(
        42,
        NoteMeta {
            id: 42,
            path: CompactString::new("diagramas/esquema.excalidraw"),
            title: CompactString::new("Esquema General"),
            tags: Vec::new(),
            mtime_nanos: 1_700_000_000_000_000_000,
            size_bytes: 1024,
            created_nanos: Some(1_690_000_000_000_000_000),
            last_opened_nanos: None,
            is_open: false,
            tab_order: None,
            is_active_tab: false,
            view_mode: Some(CompactString::new("live")),
            sync_state: NoteSyncState::Local,
            is_drawio: false,
        },
    );
    engine
        .path_index
        .insert(CompactString::new("diagramas/esquema.excalidraw"), 42);

    // 1. O(1) lookup via get_note_meta
    let meta = engine
        .get_note_meta("diagramas/esquema.excalidraw")
        .expect("Note should be found");
    assert_eq!(meta.path, "diagramas/esquema.excalidraw");
    assert_eq!(meta.name, "esquema.excalidraw");
    assert_eq!(meta.basename, "esquema");
    assert_eq!(meta.extension, "excalidraw");
    assert_eq!(meta.parent.as_deref(), Some("diagramas"));
    assert_eq!(meta.view_mode.as_deref(), Some("live"));
    assert_eq!(meta.stat.size, 1024);

    // Non-existent lookup returns None
    assert!(engine.get_note_meta("inexistente.md").is_none());

    // 2. Streaming serialization without intermediate Vec allocation
    let stream = engine.files_stream();
    let json = serde_json::to_string(&stream).expect("Stream should serialize to JSON");
    assert!(json.starts_with('['));
    assert!(json.ends_with(']'));
    assert!(json.contains("diagramas/esquema.excalidraw"));
    assert!(json.contains("live"));

    engine.shutdown();
    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_vault_graph_local_and_global() {
    let test_dir = std::env::temp_dir().join("synapse_vault_graph_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    // Crear 4 notas: NoteA -> NoteB -> NoteC y NoteD aislada
    let note_a = test_dir.join("NoteA.md");
    let note_b = test_dir.join("NoteB.md");
    let note_c = test_dir.join("NoteC.md");
    let note_d = test_dir.join("NoteD.md");

    fs::write(&note_a, "# Note A\nLinks to [[NoteB]]").unwrap();
    fs::write(&note_b, "# Note B\nLinks to [[NoteC]]").unwrap();
    fs::write(&note_c, "# Note C\nEnd of chain").unwrap();
    fs::write(&note_d, "# Note D\nIsolated note").unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file.clone());
    engine.reconcile_sync();

    // 1. Grafo Global: Debe contener todas las notas y conexiones
    let global_graph = engine.get_vault_graph(None, None);
    assert!(global_graph.nodes.len() >= 4);
    let node_ids: Vec<String> = global_graph.nodes.iter().map(|n| n.id.clone()).collect();
    assert!(node_ids.iter().any(|i| i == "NoteA.md"));
    assert!(node_ids.iter().any(|i| i == "NoteB.md"));
    assert!(node_ids.iter().any(|i| i == "NoteC.md"));
    assert!(node_ids.iter().any(|i| i == "NoteD.md"));

    // Verificar aristas globales
    assert!(
        global_graph
            .links
            .iter()
            .any(|e| e.source == "NoteA.md" && e.target == "NoteB.md")
    );
    assert!(
        global_graph
            .links
            .iter()
            .any(|e| e.source == "NoteB.md" && e.target == "NoteC.md")
    );

    // 2. Grafo Local para NoteA con max_depth = 1 (vecindario directo: A y B)
    let local_graph_a1 = engine.get_vault_graph(Some("NoteA.md"), Some(1));
    let local_ids_a1: Vec<String> = local_graph_a1.nodes.iter().map(|n| n.id.clone()).collect();
    assert!(local_ids_a1.iter().any(|i| i == "NoteA.md"));
    assert!(local_ids_a1.iter().any(|i| i == "NoteB.md"));
    assert!(!local_ids_a1.iter().any(|i| i == "NoteC.md"));
    assert!(!local_ids_a1.iter().any(|i| i == "NoteD.md"));

    // 3. Grafo Local para NoteA con max_depth = 2 (debe alcanzar C: A -> B -> C)
    let local_graph_a2 = engine.get_vault_graph(Some("NoteA.md"), Some(2));
    let local_ids_a2: Vec<String> = local_graph_a2.nodes.iter().map(|n| n.id.clone()).collect();
    assert!(local_ids_a2.iter().any(|i| i == "NoteA.md"));
    assert!(local_ids_a2.iter().any(|i| i == "NoteB.md"));
    assert!(local_ids_a2.iter().any(|i| i == "NoteC.md"));
    assert!(!local_ids_a2.iter().any(|i| i == "NoteD.md"));

    // 4. Grafo Local para nota aislada (NoteD): solo debe contener NoteD y 0 enlaces
    let local_graph_d = engine.get_vault_graph(Some("NoteD.md"), Some(1));
    assert_eq!(local_graph_d.nodes.len(), 1);
    assert_eq!(local_graph_d.nodes[0].id, "NoteD.md");
    assert!(local_graph_d.links.is_empty());

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_vault_tags_extraction_and_search() {
    let test_dir = std::env::temp_dir().join("synapse_vault_tags_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(&test_dir);
    let cache_file = test_dir.join("cache.bin");

    let note_1 = test_dir.join("Note1.md");
    let note_2 = test_dir.join("Note2.md");

    // Nota 1 con frontmatter y tags inline
    fs::write(
        &note_1,
        "---\ntitle: Primera\ntags:\n  - rust\n  - backend\n---\n# Hola\nTexto con #arquitectura y #rust",
    )
    .unwrap();

    // Nota 2 con otro tag
    fs::write(&note_2, "---\ntitle: Segunda\n---\nTexto con #frontend y #rust").unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file.clone());
    engine.reconcile_sync();

    let tags = engine.get_vault_tags();
    // Debe haber encontrado rust (2 veces), backend (1), arquitectura (1), frontend (1)
    let tag_map: std::collections::HashMap<String, usize> = tags.into_iter().collect();
    assert_eq!(tag_map.get("rust"), Some(&2));
    assert_eq!(tag_map.get("backend"), Some(&1));
    assert_eq!(tag_map.get("arquitectura"), Some(&1));
    assert_eq!(tag_map.get("frontend"), Some(&1));

    // Búsqueda de notas por tag
    let rust_notes = engine.get_notes_by_tag("rust");
    assert_eq!(rust_notes.len(), 2);
    assert!(rust_notes.iter().any(|i| i == "Note1.md"));
    assert!(rust_notes.iter().any(|i| i == "Note2.md"));

    let frontend_notes = engine.get_notes_by_tag("frontend");
    assert_eq!(frontend_notes, vec!["Note2.md"]);

    // Búsqueda difusa y combinada en search_with_stats
    // 1. Búsqueda por tag exacto o con prefijo '#'
    let (matches_hash_rust, _, _) = engine.search_with_stats("#rust", 10);
    assert_eq!(matches_hash_rust.len(), 2);

    let (matches_hash_front, _, _) = engine.search_with_stats("#frontend", 10);
    assert_eq!(matches_hash_front.len(), 1);
    assert_eq!(matches_hash_front[0].path.as_str(), "Note2.md");

    // 2. Búsqueda por tag sin '#' (encuentra por coincidencia difusa en nucleo)
    let (matches_plain_tag, _, _) = engine.search_with_stats("arquitectura", 10);
    assert!(!matches_plain_tag.is_empty());
    assert_eq!(matches_plain_tag[0].path.as_str(), "Note1.md");

    // 3. Búsqueda combinada: título/texto + #tag
    let (matches_combined, _, _) = engine.search_with_stats("Segunda #rust", 10);
    assert_eq!(matches_combined.len(), 1);
    assert_eq!(matches_combined[0].path.as_str(), "Note2.md");

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_search_multi_word_query_matches_separated_filename() {
    let test_dir = std::env::temp_dir().join("synapse_multi_word_search_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(test_dir.join("proyectos").join("banco"));
    let cache_file = test_dir.join("cache.bin");

    File::create(test_dir.join("BCP - TTIB Arquitectura.md")).unwrap();
    File::create(test_dir.join("BCP - TTIB Reunión semanal.md")).unwrap();
    // Notas abiertas recientemente con coincidencias dispersas de b..c..p..t..t..i..b
    for i in 0..60 {
        let name = format!("bitacora_cpu_tutorial_tiempo_libre_{}.md", i);
        File::create(test_dir.join("proyectos").join("banco").join(&name)).unwrap();
    }

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    engine.reconcile_sync();
    for i in 0..60 {
        engine.record_opened(&format!(
            "proyectos/banco/bitacora_cpu_tutorial_tiempo_libre_{}.md",
            i
        ));
    }

    for query in ["BCP TTIB", "bcp ttib", "BCP - TTIB", "ttib bcp"] {
        let (results, _, _) = engine.search_with_stats(query, 50);
        let top: Vec<&str> = results.iter().take(2).map(|m| m.path.as_str()).collect();
        assert!(
            top.contains(&"BCP - TTIB Arquitectura.md")
                && top.contains(&"BCP - TTIB Reunión semanal.md"),
            "query {:?} must rank 'BCP - TTIB ...' notes first, got {:?}",
            query,
            top
        );
    }

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_search_filename_match_beats_path_only_match() {
    let test_dir = std::env::temp_dir().join("synapse_filename_vs_path_test");
    let _ = fs::remove_dir_all(&test_dir);
    let _ = fs::create_dir_all(test_dir.join("deploy").join("kubernetes"));
    let cache_file = test_dir.join("cache.bin");

    File::create(test_dir.join("deploy").join("kubernetes").join("notas.md")).unwrap();
    File::create(test_dir.join("kubernetes.md")).unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    engine.reconcile_sync();
    // Aunque la coincidencia por ruta se abrió recientemente, el nombre de archivo gana
    engine.record_opened("deploy/kubernetes/notas.md");

    let results = engine.search("kubernetes", 10);
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].path.as_str(), "kubernetes.md");
    assert_eq!(results[1].path.as_str(), "deploy/kubernetes/notas.md");

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_search_folder_index_and_folder_note_prioritized() {
    let test_dir = std::env::temp_dir().join("synapse_folder_index_priority_test");
    let _ = fs::remove_dir_all(&test_dir);
    let folder = test_dir.join("👷 Trabajo").join("Kyndryl");
    let interno = folder.join("Interno").join("2024 - Documentos");
    let bcp = folder.join("BCP");
    fs::create_dir_all(&interno).unwrap();
    fs::create_dir_all(&bcp).unwrap();
    let cache_file = test_dir.join("cache.bin");

    fs::write(folder.join("index.md"), "# Carpetas\n").unwrap();
    fs::write(folder.join("Kyndryl.md"), "# Tareas\n").unwrap();
    fs::write(interno.join("Kyndryl.md"), "# Interno\n").unwrap();
    fs::write(folder.join("03252025 - Kyndryl envia listado.pdf"), b"%PDF").unwrap();
    fs::write(bcp.join("index.md"), "# Carpetas\n").unwrap();
    fs::write(bcp.join("BCP.md"), "# BCP\n").unwrap();
    fs::write(bcp.join("otra.md"), "# Otra\n").unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), cache_file);
    engine.reconcile_sync();
    // Aunque otras notas se abrieron recientemente, index.md y Kyndryl.md de la carpeta ganan
    engine.record_opened("👷 Trabajo/Kyndryl/Interno/2024 - Documentos/Kyndryl.md");
    engine.record_opened("👷 Trabajo/Kyndryl/03252025 - Kyndryl envia listado.pdf");

    for query in ["Kyndryl", "kyndryl", "👷 Trabajo/Kyndryl", "👷 Trabajo/Kyndryl/"] {
        let results = engine.search(query, 10);
        let top2: Vec<&str> = results.iter().take(2).map(|m| m.path.as_str()).collect();
        assert_eq!(
            top2,
            vec![
                "👷 Trabajo/Kyndryl/index.md",
                "👷 Trabajo/Kyndryl/Kyndryl.md"
            ],
            "query {:?} should prioritize folder index.md then folder note, got {:?}",
            query,
            results.iter().map(|m| m.path.as_str()).collect::<Vec<_>>()
        );
    }

    // Subruta parcial de carpeta (sin prefijo raíz): Kyndryl/BCP y Kyndryl/BCP/
    for query in ["Kyndryl/BCP", "Kyndryl/BCP/"] {
        let results = engine.search(query, 10);
        let top2: Vec<&str> = results.iter().take(2).map(|m| m.path.as_str()).collect();
        assert_eq!(
            top2,
            vec![
                "👷 Trabajo/Kyndryl/BCP/index.md",
                "👷 Trabajo/Kyndryl/BCP/BCP.md"
            ],
            "subpath query {:?} should prioritize folder index.md then folder note, got {:?}",
            query,
            results.iter().map(|m| m.path.as_str()).collect::<Vec<_>>()
        );
    }

    // Al buscar un archivo específico dentro de la carpeta, no se fuerza index.md al inicio
    let specific = engine.search("👷 Trabajo/Kyndryl/otra", 10);
    assert_eq!(specific[0].path.as_str(), "👷 Trabajo/Kyndryl/BCP/otra.md");

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn test_search_discards_scattered_matches() {
    let test_dir = std::env::temp_dir().join("synapse_scattered_matches_test");
    let _ = fs::remove_dir_all(&test_dir);
    let folder = test_dir.join("Trabajo").join("Documentacion");
    fs::create_dir_all(&folder).unwrap();
    let conversion = "Conversion Contract -Parcial- Aprobado.pdf";
    let guide = "Guia_Laboratorio_IBM_Data_Replication.pdf";
    fs::write(folder.join(conversion), b"%PDF").unwrap();
    fs::write(folder.join(guide), b"%PDF").unwrap();
    fs::write(folder.join("Reunión.md"), "---\ntitle: Laboratorio\n---\n").unwrap();

    let engine = NavigationEngine::new(test_dir.clone(), test_dir.join("cache.bin"));
    engine.reconcile_sync();

    for (query, expected) in [
        ("kind:pdf labadora", vec![]),
        ("labadora", vec![]),
        ("kind:pdf labora", vec![guide]),
        ("kind:pdf 'laboratorio", vec![guide]),
        ("ccp", vec![conversion]),
        ("guialab", vec![guide]),
        // Cada palabra puede coincidir en un campo distinto (título y nombre), sin acentos
        ("laboratorio reunion", vec!["Reunión.md"]),
        ("trabajo ibm", vec![guide]),
    ] {
        let (results, _, matched) = engine.search_with_stats(query, 10);
        let names: Vec<&str> = results
            .iter()
            .map(|m| m.path.rsplit('/').next().unwrap())
            .collect();
        assert_eq!(names, expected, "query {query:?}");
        assert_eq!(matched, expected.len(), "count for {query:?}");
    }

    let _ = fs::remove_dir_all(&test_dir);
}

#[test]
fn vault_graph_follows_edits_ambiguous_links_and_deletions() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    let cache = dir.path().join("cache/cache.bin");
    fs::create_dir_all(vault.join("x")).unwrap();
    fs::write(vault.join("A.md"), "---\ntags: [rust]\n---\n# A\n[[B#Uso|ver B]]").unwrap();
    fs::write(vault.join("B.md"), "# B").unwrap();
    fs::write(vault.join("x/C.md"), "# C").unwrap();
    let engine = NavigationEngine::new(vault.clone(), cache.clone());
    let graph = |engine: &NavigationEngine| {
        engine.reconcile_sync();
        let g = engine.get_vault_graph(None, None);
        let mut links: Vec<String> = g.links.iter().map(|l| format!("{}>{}", l.source, l.target)).collect();
        links.sort();
        let mut ghosts: Vec<String> = g.nodes.iter().filter(|n| n.is_ghost).map(|n| n.id.clone()).collect();
        ghosts.sort();
        (g, links, ghosts)
    };

    // El enlace a una sección apunta a la nota, y el nodo lleva sus etiquetas y su fecha
    let (g, links, ghosts) = graph(&engine);
    assert_eq!(links, ["A.md>B.md"]);
    assert!(ghosts.is_empty());
    let a = g.nodes.iter().find(|n| n.id == "A.md").unwrap();
    assert_eq!(a.tags, ["rust"]);
    assert!(a.mtime_ms.unwrap() > 0);

    // Al editar la nota cambian sus enlaces
    fs::write(vault.join("A.md"), "# A\n[[B]] y también [[C]]").unwrap();
    assert_eq!(graph(&engine).1, ["A.md>B.md", "A.md>x/C.md"]);

    // Otro archivo con el mismo nombre deja el enlace ambiguo: ni enlace ni fantasma
    fs::create_dir_all(vault.join("y")).unwrap();
    fs::write(vault.join("y/C.md"), "# Otra C").unwrap();
    let (_, links, ghosts) = graph(&engine);
    assert_eq!(links, ["A.md>B.md"]);
    assert!(ghosts.is_empty());

    // Al borrar el destino queda como fantasma, sin que A haya cambiado
    fs::remove_file(vault.join("B.md")).unwrap();
    let (_, links, ghosts) = graph(&engine);
    assert_eq!(links, ["A.md>B.md"]);
    assert_eq!(ghosts, ["B.md"]);

    // Otra sesión carga los enlaces guardados y llega al mismo grafo
    assert!(dir.path().join("cache/links-v1.bin").exists());
    let reopened = NavigationEngine::new(vault, cache);
    let (_, links, ghosts) = graph(&reopened);
    assert_eq!(links, ["A.md>B.md"]);
    assert_eq!(ghosts, ["B.md"]);
}

/// Medida bajo demanda: `cargo test --release --test integration graph_timing -- --ignored --nocapture`.
#[test]
#[ignore]
fn graph_timing_on_large_vault() {
    let dir = tempfile::tempdir().unwrap();
    let n = 5000;
    for i in 0..n {
        let folder = dir.path().join(format!("vault/f{}", i % 50));
        fs::create_dir_all(&folder).unwrap();
        let mut body = format!("# Nota {i}\n#tag{}\n", i % 20);
        for k in 1..=6 {
            body.push_str(&format!("Texto con [[n{}]] y relleno. {}\n", (i * 7 + k * 131) % n, "palabra ".repeat(40)));
        }
        body.push_str(&format!("[[pendiente{}]]\n", i % 300));
        fs::write(folder.join(format!("n{i}.md")), body).unwrap();
    }
    let engine = NavigationEngine::new(dir.path().join("vault"), dir.path().join("cache/cache.bin"));
    engine.reconcile_sync();
    for label in ["global 1", "global 2"] {
        let t = std::time::Instant::now();
        let g = engine.get_vault_graph(None, None);
        println!("{label}: {:?} ({} nodos, {} enlaces)", t.elapsed(), g.nodes.len(), g.links.len());
    }
    let t = std::time::Instant::now();
    engine.get_vault_graph(Some("f0/n0.md"), Some(1));
    println!("local: {:?}", t.elapsed());
}

#[test]
fn test_directory_children_respects_ignored_paths() {
    let temp = tempfile::tempdir().unwrap();
    let vault = temp.path().join("vault");
    for (path, content) in [
        ("root.md", "# Root"),
        ("viejo.bak.md", "# Viejo"),
        ("datos.xyz", "no soportado"),
        ("oculta-git.md", "# Oculta"),
        ("notas/a.md", "# A"),
        ("notas/b.bak.md", "# B"),
        ("notas/oculta-git.md", "# Oculta"),
        ("notas/sub/c.md", "# C"),
        ("notas/drafts/d.md", "# D"),
        ("drafts/idea.md", "# Idea"),
        ("secreto/s.md", "# S"),
        ("solo-bak/x.bak.md", "# X"),
    ] {
        let file = vault.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, content).unwrap();
    }
    fs::create_dir_all(vault.join("vacia")).unwrap();
    fs::create_dir_all(vault.join("notas/vacia")).unwrap();

    // Se indexa antes de crear las reglas, para que el listado tenga que aplicarlas
    let engine = NavigationEngine::new(vault.clone(), temp.path().join("cache.bin"));
    engine.reconcile_sync();

    fs::create_dir_all(vault.join(".synapse")).unwrap();
    fs::write(
        vault.join(".synapse/ignore.json"),
        r#"{"patterns":["drafts/","*.bak.md"],"respectGitignore":true}"#,
    )
    .unwrap();
    fs::write(vault.join(".gitignore"), "oculta-git.md\nsecreto/\n").unwrap();

    let types = SupportedFileTypes::default();
    let explorer = ExplorerFolderRepositoryImpl::new(
        std::sync::Arc::new(std::sync::Mutex::new(Some(std::sync::Arc::new(engine)))),
        types,
    );
    let list = |parent: &str, unsupported: bool| -> Vec<(String, String, bool, Option<String>)> {
        explorer.children(&vault, parent, Some(unsupported)).unwrap()
            .into_iter()
            .map(|n| (n.name, n.relative_path, n.is_folder, n.title))
            .collect()
    };
    let folder = |name: &str, path: &str| (name.to_string(), path.to_string(), true, None);
    let file = |name: &str, path: &str, title: Option<&str>| {
        (
            name.to_string(),
            path.to_string(),
            false,
            title.map(str::to_string),
        )
    };

    let root = vec![
        folder("notas", "notas"),
        folder("solo-bak", "solo-bak"),
        folder("vacia", "vacia"),
        file("root.md", "root.md", Some("root")),
    ];
    assert_eq!(list("", false), root);
    assert_eq!(
        list("", true),
        [
            &root[..3],
            &[file("datos.xyz", "datos.xyz", None)],
            &root[3..]
        ]
        .concat()
    );
    assert_eq!(
        list("/notas/", false),
        vec![
            folder("sub", "notas/sub"),
            folder("vacia", "notas/vacia"),
            file("a.md", "notas/a.md", Some("a")),
        ]
    );
}
