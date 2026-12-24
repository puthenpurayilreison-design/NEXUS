//! PDF Studio: join and cut, pictures to PDF, PDF to pictures, smaller PDFs, watermark
//! and removal of hidden details.

use crate::compressor::CompressorManager;
use crate::db::Database;
use crate::error::{NexusError, NexusResult};
use crate::logging::StructuredLogger;
use crate::media_jobs::file_stem_from_title;
use crate::pictures;
use crate::settings::SettingsManager;
use chrono::Utc;
use flate2::Compression;
use flate2::write::ZlibEncoder;
use image::GenericImageView;
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, dictionary};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use uuid::Uuid;
use zip::write::SimpleFileOptions;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfPageSummary {
    pub page_number: u32,
    pub width_pt: f32,
    pub height_pt: f32,
    pub rotation_deg: i32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PdfMetadataFields {
    pub title: Option<String>,
    pub author: Option<String>,
    pub subject: Option<String>,
    pub keywords: Option<String>,
    pub creator: Option<String>,
    pub producer: Option<String>,
    pub creation_date: Option<String>,
    pub mod_date: Option<String>,
    pub has_xmp_metadata: bool,
    pub custom_keys: Vec<String>,
    pub total_populated_fields: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfInspectResult {
    pub filename: String,
    pub staged_path: String,
    pub size_bytes: u64,
    pub version: String,
    pub page_count: usize,
    pub pages: Vec<PdfPageSummary>,
    pub metadata: PdfMetadataFields,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfCompressDirectRequest {
    pub source_path: String,
    pub display_name: Option<String>,
    pub preset: String, // high_quality | balanced | smallest_size
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfCompressDirectResult {
    pub id: String,
    pub filename: String,
    pub output_path: String,
    pub preset: String,
    pub page_count: usize,
    pub original_bytes: u64,
    pub compressed_bytes: u64,
    pub saved_bytes: i64,
    pub reduction_pct: f64,
    pub duration_ms: u64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfPagePlacement {
    pub source_path: String,
    pub page_number: u32, // 1-based page number inside source_path
    #[serde(default)]
    pub extra_rotation_deg: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfMergeSplitRequest {
    /// Ordered visual pages assembled by the user across 1 or more PDFs.
    pub pages: Vec<PdfPagePlacement>,
    /// "merge_single" | "split_ranges" | "split_each_page"
    pub export_mode: String,
    /// Optional 1-based range expression applied over `pages`, e.g. "1-3, 8, 10-12".
    pub range_expr: Option<String>,
    pub output_filename: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfOutputPart {
    pub label: String,
    pub filename: String,
    pub output_path: String,
    pub page_count: usize,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfMergeSplitResult {
    pub id: String,
    pub export_mode: String,
    pub primary_filename: String,
    pub primary_output_path: String,
    pub is_zip_bundle: bool,
    pub total_pages_exported: usize,
    pub primary_size_bytes: u64,
    pub parts: Vec<PdfOutputPart>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenderedPdfPageInput {
    pub page_number: u32,
    pub staged_path: String,
    pub width_px: u32,
    pub height_px: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfBundleImagesRequest {
    pub source_name: String,
    pub format: String, // png | jpg | webp
    pub dpi: u32,
    pub images: Vec<RenderedPdfPageInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportedPdfImageItem {
    pub page_number: u32,
    pub filename: String,
    pub output_path: String,
    pub width_px: u32,
    pub height_px: u32,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfImagesExportResult {
    pub id: String,
    pub source_name: String,
    pub format: String,
    pub dpi: u32,
    pub image_count: usize,
    pub zip_filename: String,
    pub zip_output_path: String,
    pub zip_size_bytes: u64,
    pub items: Vec<ExportedPdfImageItem>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfWatermarkCleanRequest {
    pub source_path: String,
    pub display_name: Option<String>,
    pub output_filename: Option<String>,

    // Watermark settings
    pub watermark_enabled: bool,
    pub watermark_type: String, // "text" | "image"
    pub text: Option<String>,
    pub logo_staged_path: Option<String>,
    pub opacity: f32,               // 0.05 ..= 1.0
    pub rotation_deg: f32,          // -90.0 ..= 90.0
    pub scale: f32,                 // 0.2 ..= 2.5 (1.0 = default)
    pub color_hex: String,          // e.g. "#EF4444"
    pub placement: String,          // "center" | "tiled" | "header" | "footer"
    pub page_range: Option<String>, // Optional subset like "1-3", None/empty = all pages

    // Metadata scrubbing settings
    pub strip_metadata: bool,
    pub clean_title: Option<String>,
    pub clean_author: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfWatermarkCleanResult {
    pub id: String,
    pub filename: String,
    pub output_path: String,
    pub page_count: usize,
    pub watermarked_pages: usize,
    pub scrubbed_fields_count: usize,
    pub input_bytes: u64,
    pub output_bytes: u64,
    pub metadata_after: PdfMetadataFields,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfStudioHistoryItem {
    pub id: String,
    pub tool: String,
    pub filename: String,
    pub output_path: String,
    pub input_bytes: u64,
    pub output_bytes: u64,
    pub page_count: usize,
    pub summary: String,
    pub created_at: String,
}

#[derive(Clone)]
pub struct PdfStudioManager {
    db: Database,
    settings: Arc<SettingsManager>,
    logger: StructuredLogger,
    data_dir: PathBuf,
}

impl PdfStudioManager {
    pub fn new(
        db: Database,
        settings: Arc<SettingsManager>,
        logger: StructuredLogger,
        data_dir: PathBuf,
    ) -> Self {
        Self {
            db,
            settings,
            logger,
            data_dir,
        }
    }

    pub(crate) fn db(&self) -> &Database {
        &self.db
    }

    pub(crate) fn studio_dir(&self, sub: &str) -> NexusResult<PathBuf> {
        let base = self
            .settings
            .get()
            .ok()
            .map(|s| PathBuf::from(s.conversion_output_dir))
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| self.data_dir.join("PDFStudio"));
        let dir = base.join("PDFStudio").join(sub);
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    pub(crate) fn clean_stem(raw_name: &str) -> String {
        let stem = Path::new(raw_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("document");
        file_stem_from_title(stem)
    }

    /// A name somebody typed: "Report v1.2" has no file ending to cut off.
    fn typed_stem(name: &str) -> String {
        let n = name.trim();
        let n = n
            .strip_suffix(".pdf")
            .or_else(|| n.strip_suffix(".PDF"))
            .unwrap_or(n);
        file_stem_from_title(n)
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn record_history(
        &self,
        tool: &str,
        filename: &str,
        output_path: &str,
        input_bytes: u64,
        output_bytes: u64,
        page_count: usize,
        summary: &str,
    ) {
        let now = Utc::now().to_rfc3339();
        let id = Uuid::new_v4().to_string();
        let _ = self.db.with_conn(|conn| {
            conn.execute(
                r#"
                INSERT INTO pdf_studio_history (
                    id, tool, filename, output_path, input_bytes, output_bytes, page_count, summary, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                "#,
                params![
                    id,
                    tool,
                    filename,
                    output_path,
                    input_bytes as i64,
                    output_bytes as i64,
                    page_count as i64,
                    summary,
                    now,
                ],
            )?;
            Ok(())
        });
    }

    pub fn list_history(&self) -> NexusResult<Vec<PdfStudioHistoryItem>> {
        self.db.with_conn(|conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, tool, filename, output_path, input_bytes, output_bytes, page_count, summary, created_at
                FROM pdf_studio_history
                ORDER BY created_at DESC
                LIMIT 80
                "#,
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(PdfStudioHistoryItem {
                    id: row.get(0)?,
                    tool: row.get(1)?,
                    filename: row.get(2)?,
                    output_path: row.get(3)?,
                    input_bytes: row.get::<_, i64>(4)? as u64,
                    output_bytes: row.get::<_, i64>(5)? as u64,
                    page_count: row.get::<_, i64>(6)? as usize,
                    summary: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
    }

    pub fn clear_history(&self) -> NexusResult<usize> {
        self.db.with_conn(|conn| {
            let n = conn.execute("DELETE FROM pdf_studio_history", [])?;
            Ok(n)
        })
    }

    // =========================================================================
    // 1. PDF INSPECT (Pages, Dimensions, Rotations & Hidden Metadata)
    // =========================================================================

    pub async fn inspect_pdf(
        &self,
        staged_path: &str,
        display_name: Option<String>,
    ) -> NexusResult<PdfInspectResult> {
        let p = PathBuf::from(staged_path);
        let disp = display_name.clone();
        tokio::task::spawn_blocking(move || Self::inspect_pdf_blocking(&p, disp))
            .await
            .map_err(|e| NexusError::Internal(e.to_string()))?
    }

    pub fn inspect_pdf_blocking(
        path: &Path,
        display_name: Option<String>,
    ) -> NexusResult<PdfInspectResult> {
        if !path.exists() || !path.is_file() {
            return Err(NexusError::Validation(format!(
                "PDF file not found: {}",
                path.display()
            )));
        }
        let size_bytes = std::fs::metadata(path)?.len();
        let doc = open_pdf(path)?;

        let pages_map = doc.get_pages();
        let mut pages = Vec::with_capacity(pages_map.len());
        for (&page_num, &page_id) in &pages_map {
            let (w, h) = resolve_page_dimensions(&doc, page_id);
            let rot = resolve_page_rotation(&doc, page_id);
            pages.push(PdfPageSummary {
                page_number: page_num,
                width_pt: w,
                height_pt: h,
                rotation_deg: rot,
            });
        }

        let metadata = extract_metadata_fields(&doc);
        let filename = display_name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| crate::given_name(path));

        Ok(PdfInspectResult {
            filename,
            staged_path: path.to_string_lossy().into_owned(),
            size_bytes,
            version: doc.version.clone(),
            page_count: pages.len(),
            pages,
            metadata,
        })
    }

    // =========================================================================
    // 2. DIRECT PDF COMPRESSION (With Immediate Before/After Telemetry)
    // =========================================================================

    pub async fn compress_pdf_direct(
        &self,
        req: PdfCompressDirectRequest,
    ) -> NexusResult<PdfCompressDirectResult> {
        let src = PathBuf::from(&req.source_path);
        if !src.exists() || !src.is_file() {
            return Err(NexusError::Validation(format!(
                "Source PDF does not exist: {}",
                req.source_path
            )));
        }
        let original_bytes = std::fs::metadata(&src)?.len();
        if original_bytes == 0 {
            return Err(NexusError::Validation(
                "Cannot compress an empty PDF.".into(),
            ));
        }

        let preset = CompressorManager::normalize_preset(&req.preset).to_string();
        let raw_name = req
            .display_name
            .clone()
            .unwrap_or_else(|| crate::given_name(&src));
        let stem = Self::clean_stem(&raw_name);
        let out_dir = self.studio_dir("Compressed")?;
        let out_path = crate::free_path(&out_dir, &format!("{stem} small"), "pdf");
        let filename = file_name(&out_path);

        let src_c = src.clone();
        let out_c = out_path.clone();
        let preset_c = preset.clone();

        let started = Instant::now();
        let page_count = tokio::task::spawn_blocking(move || -> NexusResult<usize> {
            let pages = open_pdf(&src_c)?.get_pages().len();
            if let Err(e) = CompressorManager::compress_pdf_blocking(&src_c, &out_c, &preset_c) {
                let _ = std::fs::remove_file(&out_c);
                return Err(e);
            }
            Ok(pages)
        })
        .await
        .map_err(|e| NexusError::Internal(e.to_string()))??;

        let duration_ms = started.elapsed().as_millis() as u64;
        let compressed_bytes = std::fs::metadata(&out_path)?.len();
        let saved_bytes = (original_bytes as i64) - (compressed_bytes as i64);
        let reduction_pct = if original_bytes > 0 {
            ((saved_bytes as f64) / (original_bytes as f64) * 1000.0).round() / 10.0
        } else {
            0.0
        };

        let out_str = out_path.to_string_lossy().into_owned();
        self.record_history(
            "compress",
            &filename,
            &out_str,
            original_bytes,
            compressed_bytes,
            page_count,
            &if reduction_pct > 0.0 {
                format!("{reduction_pct:.0}% smaller")
            } else {
                "Already as small as it gets".to_string()
            },
        );

        self.logger.info(
            "pdf_studio",
            &format!(
                "Compressed PDF '{}' ({} -> {} bytes, {:.1}% saved)",
                filename, original_bytes, compressed_bytes, reduction_pct
            ),
        );

        Ok(PdfCompressDirectResult {
            id: Uuid::new_v4().to_string(),
            filename,
            output_path: out_str,
            preset,
            page_count,
            original_bytes,
            compressed_bytes,
            saved_bytes,
            reduction_pct,
            duration_ms,
            created_at: Utc::now().to_rfc3339(),
        })
    }

    // =========================================================================
    // 3. LOSSLESS MERGE & SPLIT PDFS (Multi-Doc Reorder, Delete & Range Split)
    // =========================================================================

    pub async fn merge_or_split_pdfs(
        &self,
        req: PdfMergeSplitRequest,
    ) -> NexusResult<PdfMergeSplitResult> {
        if req.pages.is_empty() {
            return Err(NexusError::Validation(
                "At least one PDF page must be selected to export.".into(),
            ));
        }

        let out_dir = self.studio_dir("MergeSplit")?;
        let base_stem = Self::typed_stem(
            req.output_filename
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Document"),
        );
        let input_bytes: u64 = {
            let mut seen = HashSet::new();
            req.pages
                .iter()
                .filter(|p| seen.insert(p.source_path.clone()))
                .filter_map(|p| std::fs::metadata(&p.source_path).ok())
                .map(|m| m.len())
                .sum()
        };

        let req_c = req.clone();
        let out_dir_c = out_dir.clone();
        let stem_c = base_stem.clone();

        let res = tokio::task::spawn_blocking(move || {
            Self::merge_or_split_blocking(&req_c, &out_dir_c, &stem_c)
        })
        .await
        .map_err(|e| NexusError::Internal(e.to_string()))??;

        self.record_history(
            "merge_split",
            &res.primary_filename,
            &res.primary_output_path,
            input_bytes,
            res.primary_size_bytes,
            res.total_pages_exported,
            &if res.parts.len() == 1 {
                pages_said(res.total_pages_exported)
            } else {
                format!(
                    "{} in {} files",
                    pages_said(res.total_pages_exported),
                    res.parts.len()
                )
            },
        );

        Ok(res)
    }

    fn merge_or_split_blocking(
        req: &PdfMergeSplitRequest,
        out_dir: &Path,
        base_stem: &str,
    ) -> NexusResult<PdfMergeSplitResult> {
        let total_visual = req.pages.len();
        let mode = req.export_mode.trim().to_lowercase();

        // Build groups of 1-based visual indices into `req.pages`
        let groups: Vec<(String, Vec<usize>)> = match mode.as_str() {
            "split_each_page" => {
                let active_indices = if let Some(expr) = req
                    .range_expr
                    .as_ref()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    let parsed = parse_page_ranges(expr, total_visual)?;
                    parsed.into_iter().flat_map(|(_, v)| v).collect::<Vec<_>>()
                } else {
                    (1..=total_visual).collect()
                };
                active_indices
                    .into_iter()
                    .map(|idx1| (format!("p{}", idx1), vec![idx1 - 1]))
                    .collect()
            }
            "split_ranges" => {
                let expr = req
                    .range_expr
                    .as_deref()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        NexusError::Validation(
                            "Enter page ranges to split (for example: 1-3, 4-6, 8).".into(),
                        )
                    })?;
                let parsed = parse_page_ranges(expr, total_visual)?;
                parsed
                    .into_iter()
                    .map(|(lbl, indices1)| {
                        (
                            lbl,
                            indices1.into_iter().map(|i| i - 1).collect::<Vec<usize>>(),
                        )
                    })
                    .collect()
            }
            _ => {
                // "merge_single": if range_expr is provided, filter visual pages by range_expr in exact order; otherwise include all visual pages
                let indices0: Vec<usize> = if let Some(expr) = req
                    .range_expr
                    .as_deref()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    let parsed = parse_page_ranges(expr, total_visual)?;
                    parsed
                        .into_iter()
                        .flat_map(|(_, v)| v.into_iter().map(|i| i - 1))
                        .collect()
                } else {
                    (0..total_visual).collect()
                };
                if indices0.is_empty() {
                    return Err(NexusError::Validation(
                        "No pages matched the specified range.".into(),
                    ));
                }
                vec![("merged".into(), indices0)]
            }
        };

        // Load each unique source PDF once
        let mut doc_cache: HashMap<String, Document> = HashMap::new();
        for placement in &req.pages {
            if !doc_cache.contains_key(&placement.source_path) {
                let p = Path::new(&placement.source_path);
                if !p.exists() {
                    return Err(NexusError::Validation(format!(
                        "Source PDF missing: {}",
                        placement.source_path
                    )));
                }
                doc_cache.insert(placement.source_path.clone(), open_pdf(p)?);
            }
        }

        // Several results share one folder-like name, so a second export of the
        // same document stands beside the first.
        let set = if groups.len() > 1 {
            file_stem(&crate::free_path(out_dir, base_stem, "zip"))
        } else {
            base_stem.to_string()
        };
        let mut parts: Vec<PdfOutputPart> = Vec::with_capacity(groups.len());
        let mut total_pages_exported = 0usize;

        for (g_idx, (label, indices0)) in groups.iter().enumerate() {
            let placements: Vec<&PdfPagePlacement> =
                indices0.iter().filter_map(|&i| req.pages.get(i)).collect();
            if placements.is_empty() {
                continue;
            }
            let wanted = if groups.len() == 1 && mode == "merge_single" {
                base_stem.to_string()
            } else if mode == "split_each_page" {
                // Numbers of equal length keep the files in order.
                format!(
                    "{set} page {:0w$}",
                    indices0[0] + 1,
                    w = total_visual.to_string().len()
                )
            } else {
                format!(
                    "{set} part {:0w$}, {}",
                    g_idx + 1,
                    pages_label(label),
                    w = groups.len().to_string().len()
                )
            };
            let part_path = crate::free_path(out_dir, &wanted, "pdf");
            let part_filename = file_name(&part_path);

            if let Err(e) = build_lossless_assembled_pdf(&placements, &doc_cache, &part_path) {
                let _ = std::fs::remove_file(&part_path);
                for p in &parts {
                    let _ = std::fs::remove_file(&p.output_path);
                }
                return Err(e);
            }
            let part_bytes = std::fs::metadata(&part_path)?.len();
            total_pages_exported += placements.len();

            parts.push(PdfOutputPart {
                label: label.clone(),
                filename: part_filename,
                output_path: part_path.to_string_lossy().into_owned(),
                page_count: placements.len(),
                size_bytes: part_bytes,
            });
        }

        if parts.is_empty() {
            return Err(NexusError::Validation(
                "No output PDF pages were produced.".into(),
            ));
        }

        // If multiple split files were produced (or split mode was explicitly requested with >1 part), bundle into a clean .ZIP as primary download while keeping individual parts downloadable!
        if parts.len() > 1 {
            let zip_path = crate::free_path(out_dir, &set, "zip");
            let zip_filename = file_name(&zip_path);
            let zf = BufWriter::new(File::create(&zip_path)?);
            let mut zip_writer = zip::ZipWriter::new(zf);
            let opts = SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated)
                .compression_level(Some(6));

            for part in &parts {
                zip_writer
                    .start_file(&part.filename, opts)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
                let mut reader = BufReader::new(File::open(&part.output_path)?);
                std::io::copy(&mut reader, &mut zip_writer)?;
            }
            zip_writer
                .finish()
                .map_err(|e| NexusError::Conversion(e.to_string()))?;
            let zip_bytes = std::fs::metadata(&zip_path)?.len();

            Ok(PdfMergeSplitResult {
                id: Uuid::new_v4().to_string(),
                export_mode: mode,
                primary_filename: zip_filename,
                primary_output_path: zip_path.to_string_lossy().into_owned(),
                is_zip_bundle: true,
                total_pages_exported,
                primary_size_bytes: zip_bytes,
                parts,
                created_at: Utc::now().to_rfc3339(),
            })
        } else {
            let first = parts[0].clone();
            Ok(PdfMergeSplitResult {
                id: Uuid::new_v4().to_string(),
                export_mode: mode,
                primary_filename: first.filename,
                primary_output_path: first.output_path,
                is_zip_bundle: false,
                total_pages_exported,
                primary_size_bytes: first.size_bytes,
                parts,
                created_at: Utc::now().to_rfc3339(),
            })
        }
    }

    // =========================================================================
    // 4. PDF TO IMAGES BUNDLER (High-DPI PNG / JPG / WebP + Instant ZIP)
    // =========================================================================

    pub async fn bundle_exported_images(
        &self,
        req: PdfBundleImagesRequest,
    ) -> NexusResult<PdfImagesExportResult> {
        if req.images.is_empty() {
            return Err(NexusError::Validation(
                "Select at least one PDF page to export as an image.".into(),
            ));
        }

        let fmt = match req.format.trim().to_lowercase().as_str() {
            "jpg" | "jpeg" => "jpg",
            "webp" => "webp",
            _ => "png",
        }
        .to_string();
        let stem = Self::clean_stem(&req.source_name);
        let export_dir = {
            let base = self.studio_dir("PDF-to-Images")?;
            let mut n = 1;
            loop {
                let d = base.join(if n == 1 {
                    stem.clone()
                } else {
                    format!("{stem} ({n})")
                });
                if !d.exists() {
                    break d;
                }
                n += 1;
            }
        };
        std::fs::create_dir_all(&export_dir)?;

        let req_c = req.clone();
        let fmt_c = fmt.clone();
        let stem_c = stem.clone();
        let dir_c = export_dir.clone();

        let res = tokio::task::spawn_blocking(move || -> NexusResult<PdfImagesExportResult> {
            let mut exported_items = Vec::with_capacity(req_c.images.len());
            let digits = req_c
                .images
                .iter()
                .map(|i| i.page_number)
                .max()
                .unwrap_or(1)
                .to_string()
                .len();

            for item in &req_c.images {
                let staged = Path::new(&item.staged_path);
                if !staged.exists() || !staged.is_file() {
                    return Err(NexusError::Validation(format!(
                        "Rendered image for page {} was not found.",
                        item.page_number
                    )));
                }
                let fname = format!("{} page {:0digits$}.{}", stem_c, item.page_number, fmt_c);
                let dst = dir_c.join(&fname);
                std::fs::copy(staged, &dst)?;
                let sz = std::fs::metadata(&dst)?.len();

                exported_items.push(ExportedPdfImageItem {
                    page_number: item.page_number,
                    filename: fname,
                    output_path: dst.to_string_lossy().into_owned(),
                    width_px: item.width_px,
                    height_px: item.height_px,
                    size_bytes: sz,
                });
            }

            let zip_filename = format!("{stem_c}.zip");
            let zip_path = dir_c.join(&zip_filename);
            let zf = BufWriter::new(File::create(&zip_path)?);
            let mut writer = zip::ZipWriter::new(zf);
            // Pictures are packed already.
            let opts =
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);

            for exp in &exported_items {
                writer
                    .start_file(&exp.filename, opts)
                    .map_err(|e| NexusError::Conversion(e.to_string()))?;
                let mut reader = BufReader::new(File::open(&exp.output_path)?);
                std::io::copy(&mut reader, &mut writer)?;
            }
            writer
                .finish()
                .map_err(|e| NexusError::Conversion(e.to_string()))?;
            let zip_size = std::fs::metadata(&zip_path)?.len();

            Ok(PdfImagesExportResult {
                id: Uuid::new_v4().to_string(),
                source_name: req_c.source_name.clone(),
                format: fmt_c,
                dpi: req_c.dpi,
                image_count: exported_items.len(),
                zip_filename,
                zip_output_path: zip_path.to_string_lossy().into_owned(),
                zip_size_bytes: zip_size,
                items: exported_items,
                created_at: Utc::now().to_rfc3339(),
            })
        })
        .await
        .map_err(|e| NexusError::Internal(e.to_string()))??;

        self.record_history(
            "pdf_to_images",
            &res.zip_filename,
            &res.zip_output_path,
            0,
            res.zip_size_bytes,
            res.image_count,
            &format!(
                "{} {} picture{}, {} dpi",
                res.image_count,
                res.format.to_uppercase(),
                if res.image_count == 1 { "" } else { "s" },
                res.dpi
            ),
        );

        Ok(res)
    }

    // =========================================================================
    // 5. WATERMARK & METADATA CLEANER (Diagonal Text / Alpha Logo + Scrubbing)
    // =========================================================================

    pub async fn watermark_and_clean(
        &self,
        req: PdfWatermarkCleanRequest,
    ) -> NexusResult<PdfWatermarkCleanResult> {
        let src = PathBuf::from(&req.source_path);
        if !src.exists() || !src.is_file() {
            return Err(NexusError::Validation(format!(
                "Source PDF not found: {}",
                req.source_path
            )));
        }
        if !req.watermark_enabled && !req.strip_metadata {
            return Err(NexusError::Validation(
                "Switch on the watermark or the cleaning first.".into(),
            ));
        }

        let out_dir = self.studio_dir("WatermarkedCleaned")?;
        let raw_base = req
            .output_filename
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or(req.display_name.as_deref())
            .unwrap_or("Document");
        let typed = req
            .output_filename
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
        let stem = if typed {
            Self::typed_stem(raw_base)
        } else {
            Self::clean_stem(raw_base)
        };
        let wanted = match (typed, req.watermark_enabled) {
            (true, _) => stem,
            (false, true) => format!("{stem} with watermark"),
            (false, false) => format!("{stem} clean"),
        };
        let out_path = crate::free_path(&out_dir, &wanted, "pdf");
        let filename = file_name(&out_path);

        let req_c = req.clone();
        let out_c = out_path.clone();

        let res = tokio::task::spawn_blocking(move || {
            Self::watermark_and_clean_blocking(&req_c, &out_c, &filename).inspect_err(|_| {
                let _ = std::fs::remove_file(&out_c);
            })
        })
        .await
        .map_err(|e| NexusError::Internal(e.to_string()))??;

        self.record_history(
            "watermark_clean",
            &res.filename,
            &res.output_path,
            res.input_bytes,
            res.output_bytes,
            res.page_count,
            &match (res.watermarked_pages, res.scrubbed_fields_count) {
                (0, n) => format!("{n} hidden detail{} removed", if n == 1 { "" } else { "s" }),
                (p, 0) => format!("Watermark on {}", pages_said(p)),
                (p, n) => format!(
                    "Watermark on {}, {n} hidden detail{} removed",
                    pages_said(p),
                    if n == 1 { "" } else { "s" }
                ),
            },
        );

        Ok(res)
    }

    /// Make searchable: the words read by OCR in the page go under the original pages.
    pub async fn searchable(
        &self,
        req: crate::ocr_layer::OcrLayerRequest,
    ) -> NexusResult<crate::ocr_layer::OcrLayerResult> {
        let src = PathBuf::from(&req.source_path);
        if !src.is_file() {
            return Err(NexusError::Validation(
                "The PDF is no longer there. Open it again.".into(),
            ));
        }
        if req.pages.len() > 2000 || req.pages.iter().any(|p| p.words.len() > 20_000) {
            return Err(NexusError::Validation(
                "Too many pages or words in one go.".into(),
            ));
        }
        let out_dir = self.studio_dir("Searchable")?;
        let stem = Self::clean_stem(req.display_name.as_deref().unwrap_or("Document"));
        let out_path = crate::free_path(&out_dir, &format!("{stem} searchable"), "pdf");
        let (src_c, out_c, pages) = (src.clone(), out_path.clone(), req.pages.clone());
        let (page_count, touched, words) = tokio::task::spawn_blocking(move || {
            crate::ocr_layer::write_searchable(&src_c, &pages, &out_c).inspect_err(|_| {
                let _ = std::fs::remove_file(&out_c);
            })
        })
        .await
        .map_err(|e| NexusError::Internal(e.to_string()))??;
        let input_bytes = std::fs::metadata(&src)?.len();
        let output_bytes = std::fs::metadata(&out_path)?.len();
        let filename = file_name(&out_path);
        let output_path = out_path.to_string_lossy().into_owned();
        self.record_history(
            "searchable",
            &filename,
            &output_path,
            input_bytes,
            output_bytes,
            page_count,
            &format!("Text on {} · {words} words", pages_said(touched)),
        );
        Ok(crate::ocr_layer::OcrLayerResult {
            filename,
            output_path,
            page_count,
            pages_with_new_text: touched,
            words,
            input_bytes,
            output_bytes,
        })
    }

    fn watermark_and_clean_blocking(
        req: &PdfWatermarkCleanRequest,
        dst: &Path,
        out_filename: &str,
    ) -> NexusResult<PdfWatermarkCleanResult> {
        let src = Path::new(&req.source_path);
        let input_bytes = std::fs::metadata(src)?.len();
        let mut doc = open_pdf(src)?;

        let pages_map = doc.get_pages();
        let total_pages = pages_map.len();
        if total_pages == 0 {
            return Err(NexusError::Validation("PDF has 0 pages.".into()));
        }

        // Determine target 1-based pages for watermark
        let target_pages: HashSet<u32> = if let Some(expr) = req
            .page_range
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            parse_page_ranges(expr, total_pages)?
                .into_iter()
                .flat_map(|(_, v)| v.into_iter().map(|p| p as u32))
                .collect()
        } else {
            pages_map.keys().copied().collect()
        };

        let mut watermarked_pages = 0usize;

        if req.watermark_enabled {
            let opacity = req.opacity.clamp(0.04, 1.0);
            let rot_deg = req.rotation_deg.clamp(-90.0, 90.0);
            let scale = req.scale.clamp(0.15, 3.0);
            let placement = req.placement.trim().to_lowercase();

            // Shared ExtGState for smooth PDF alpha blending
            let gs_id = doc.add_object(dictionary! {
                "Type" => "ExtGState",
                "ca" => Object::Real(opacity as f64),
                "CA" => Object::Real(opacity as f64),
                "AIS" => false,
                "BM" => "Normal",
            });

            let is_image_wm = req.watermark_type.trim().eq_ignore_ascii_case("image");

            // Prepare either shared Font object OR shared Image XObject (+ optional SMask)
            let mut wm_font_id: Option<ObjectId> = None;
            let mut wm_logo_info: Option<(ObjectId, u32, u32)> = None;
            let colour = parse_hex_rgb_f32(&req.color_hex);
            let words = req.text.as_deref().map(str::trim).unwrap_or("").to_string();
            if !is_image_wm && words.is_empty() {
                return Err(NexusError::Validation(
                    "Write the text of the watermark first.".into(),
                ));
            }
            // The built-in font of a PDF writes western European text only. Any
            // other script used to leave blank spaces: it is drawn instead.
            let drawn = !is_image_wm && winansi(&words).is_none();

            if is_image_wm || drawn {
                let img = if drawn {
                    pictures::draw_words(&words, colour)?
                } else {
                    let logo_p =
                        req.logo_staged_path
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .ok_or_else(|| {
                                NexusError::Validation(
                            "Upload a PNG, JPG, or WebP logo image for Logo Watermark mode.".into(),
                        )
                            })?;
                    let img = pictures::open(Path::new(logo_p))?.image;
                    // Enough for print at this size; a 40-megapixel logo is not.
                    if img.width().max(img.height()) > 1600 {
                        img.resize(1600, 1600, image::imageops::FilterType::Lanczos3)
                    } else {
                        img
                    }
                };
                let (lw, lh) = img.dimensions();
                if lw == 0 || lh == 0 {
                    return Err(NexusError::Validation(
                        "Logo image has invalid 0px dimensions.".into(),
                    ));
                }
                let logo_id = picture_object(&mut doc, &img)?;
                wm_logo_info = Some((logo_id, lw, lh));
            } else {
                let fid = doc.add_object(dictionary! {
                    "Type" => "Font",
                    "Subtype" => "Type1",
                    "BaseFont" => "Helvetica-Bold",
                    "Encoding" => "WinAnsiEncoding",
                });
                wm_font_id = Some(fid);
            }

            // Save-state prefix stream (`q\n`) so original page transforms never leak into our watermark
            let q_save_id = doc.add_object(Stream::new(dictionary! {}, b"q\n".to_vec()));

            for (&page_num, &page_id) in &pages_map {
                if !target_pages.contains(&page_num) {
                    continue;
                }
                // Where the page is on the sheet, and how it is turned: the mark is
                // laid out on the page the way people see it.
                let frame = page_frame(&doc, page_id);
                let (pw, ph) = (frame.seen_w, frame.seen_h);
                let ops = match wm_logo_info {
                    Some((_, lw, lh)) if drawn => {
                        build_drawn_text_ops(pw, ph, &words, lw, lh, scale, rot_deg, &placement)
                    }
                    Some((_, lw, lh)) => {
                        build_logo_watermark_ops(pw, ph, lw, lh, scale, rot_deg, &placement)
                    }
                    None => {
                        build_text_watermark_ops(pw, ph, &words, scale, rot_deg, colour, &placement)
                    }
                };

                // Close the `q` around the page first, then draw from a clean start.
                let full_ops = format!("Q\nq {} cm\n{ops}Q\n", frame.matrix);
                let mut z = ZlibEncoder::new(Vec::new(), Compression::best());
                z.write_all(full_ops.as_bytes())?;
                let wm_stream_id = doc.add_object(
                    Stream::new(dictionary! { "Filter" => "FlateDecode" }, z.finish()?)
                        .with_compression(false),
                );

                attach_watermark_to_page(
                    &mut doc,
                    page_id,
                    q_save_id,
                    wm_stream_id,
                    gs_id,
                    wm_font_id,
                    wm_logo_info.map(|(id, _, _)| id),
                )?;
                watermarked_pages += 1;
            }
        }

        // Metadata Cleaning
        let mut scrubbed_fields_count = 0usize;
        if req.strip_metadata {
            let before = extract_metadata_fields(&doc);
            scrubbed_fields_count = before.total_populated_fields;

            // Remove old /Info object and trailer reference
            if let Ok(info_obj) = doc.trailer.get(b"Info").cloned() {
                doc.trailer.remove(b"Info");
                if let Object::Reference(info_id) = info_obj {
                    doc.objects.remove(&info_id);
                }
            }
            doc.trailer.remove(b"ID");

            // Strip XMP /Metadata and /PieceInfo from Catalog
            let mut xmp_to_delete: Vec<ObjectId> = Vec::new();
            if let Ok(cat) = doc.catalog_mut() {
                if let Ok(Object::Reference(mid)) = cat.get(b"Metadata") {
                    xmp_to_delete.push(*mid);
                }
                cat.remove(b"Metadata");
                cat.remove(b"PieceInfo");
                cat.remove(b"LastModified");
            }
            for mid in xmp_to_delete {
                doc.objects.remove(&mid);
            }

            // Pages and the pictures on them carry notes of their own: which
            // camera, which program, when.
            for obj in doc.objects.values_mut() {
                let dict = match obj {
                    Object::Dictionary(d) => d,
                    Object::Stream(s) => &mut s.dict,
                    _ => continue,
                };
                dict.remove(b"PieceInfo");
                dict.remove(b"LastModified");
                if !dict
                    .get(b"Type")
                    .and_then(|t| t.as_name())
                    .is_ok_and(|t| t == b"Metadata")
                {
                    dict.remove(b"Metadata");
                }
            }

            // Optionally write clean minimal replacement Title / Author if requested
            let clean_t = req
                .clean_title
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty());
            let clean_a = req
                .clean_author
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty());

            if clean_t.is_some() || clean_a.is_some() {
                let mut clean_info = Dictionary::new();
                if let Some(t) = clean_t {
                    clean_info.set("Title", pdf_text(t));
                }
                if let Some(a) = clean_a {
                    clean_info.set("Author", pdf_text(a));
                }
                let new_info_id = doc.add_object(clean_info);
                doc.trailer.set("Info", new_info_id);
            }
        }

        doc.prune_objects();
        doc.renumber_objects();
        doc.save(dst)?;

        let output_bytes = std::fs::metadata(dst)?.len();
        let verify_doc = Document::load(dst)
            .map_err(|e| NexusError::Conversion(format!("Output verification failed: {}", e)))?;
        let metadata_after = extract_metadata_fields(&verify_doc);

        Ok(PdfWatermarkCleanResult {
            id: Uuid::new_v4().to_string(),
            filename: out_filename.to_string(),
            output_path: dst.to_string_lossy().into_owned(),
            page_count: total_pages,
            watermarked_pages,
            scrubbed_fields_count,
            input_bytes,
            output_bytes,
            metadata_after,
            created_at: Utc::now().to_rfc3339(),
        })
    }
}

// =============================================================================
// INTERNAL LOSSLESS PDF GRAPH & GEOMETRY HELPERS
// =============================================================================

/// Parse 1-based page range expressions such as `"1-3, 8, 12-10"` against `max_page`.
/// Preserves user-specified group order and handles both ascending (`1-3`) and descending (`3-1`) ranges.
pub fn parse_page_ranges(expr: &str, max_page: usize) -> NexusResult<Vec<(String, Vec<usize>)>> {
    if max_page == 0 {
        return Err(NexusError::Validation("Document has 0 pages.".into()));
    }
    let mut groups = Vec::new();
    // Keyboards and phones write "1–3" and "1; 3" just as often.
    let expr = expr.replace(['–', '—', '−'], "-").replace([';', '\n'], ",");
    let number = |s: &str, whole: &str| -> NexusResult<usize> {
        s.trim().parse().map_err(|_| {
            NexusError::Validation(format!(
                "\"{}\" is not a page. Write for example 1-3, 5.",
                whole.trim()
            ))
        })
    };
    for raw_token in expr.split(',') {
        let token = raw_token.trim();
        if token.is_empty() {
            continue;
        }
        if let Some((lhs, rhs)) = token.split_once('-') {
            // "5-" goes to the end and "-3" starts at the first page.
            let a = if lhs.trim().is_empty() && !rhs.trim().is_empty() {
                1
            } else {
                number(lhs, token)?
            };
            let b = if rhs.trim().is_empty() {
                max_page
            } else {
                number(rhs, token)?
            };
            if a == 0 || b == 0 || a > max_page || b > max_page {
                return Err(NexusError::Validation(format!(
                    "There is no page {}: the document has {}.",
                    if a == 0 || a > max_page { a } else { b },
                    pages_said(max_page)
                )));
            }
            let seq: Vec<usize> = if a <= b {
                (a..=b).collect()
            } else {
                (b..=a).rev().collect()
            };
            groups.push((format!("p{}-{}", a, b), seq));
        } else {
            let p = number(token, token)?;
            if p == 0 || p > max_page {
                return Err(NexusError::Validation(format!(
                    "There is no page {p}: the document has {}.",
                    pages_said(max_page)
                )));
            }
            groups.push((format!("p{}", p), vec![p]));
        }
    }
    if groups.is_empty() {
        return Err(NexusError::Validation(
            "Write which pages, for example 1-3, 5.".into(),
        ));
    }
    Ok(groups)
}

pub(crate) fn pages_said(n: usize) -> String {
    format!("{n} page{}", if n == 1 { "" } else { "s" })
}

/// "p3-5" becomes "pages 3-5".
fn pages_label(label: &str) -> String {
    let l = label.trim_start_matches('p');
    if l.contains('-') {
        format!("pages {l}")
    } else {
        format!("page {l}")
    }
}

fn file_name(p: &Path) -> String {
    p.file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document.pdf")
        .to_string()
}

fn file_stem(p: &Path) -> String {
    p.file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("document")
        .to_string()
}

pub(crate) fn open_pdf(path: &Path) -> NexusResult<Document> {
    if !path.is_file() {
        return Err(NexusError::NotFound(format!(
            "{} is not there any more.",
            file_name(path)
        )));
    }
    let doc = Document::load(path)
        .map_err(|_| NexusError::Conversion("This PDF is damaged, or it is not a PDF.".into()))?;
    if doc.is_encrypted() {
        return Err(NexusError::Auth(
            "This PDF is locked with a password.".into(),
        ));
    }
    if doc.get_pages().is_empty() {
        return Err(NexusError::Conversion(
            "This PDF has no pages: it is empty or damaged.".into(),
        ));
    }
    Ok(doc)
}

/// Every PDF says where it ends. One that does not was cut while it was copied or downloaded:
/// what is left opens, often with empty pages.
pub(crate) fn is_damaged(path: &Path) -> bool {
    use std::io::{Read, Seek, SeekFrom};
    let end = || -> std::io::Result<Vec<u8>> {
        let mut f = std::fs::File::open(path)?;
        let size = f.metadata()?.len();
        f.seek(SeekFrom::Start(size.saturating_sub(4096)))?;
        let mut b = Vec::new();
        f.read_to_end(&mut b)?;
        Ok(b)
    };
    end().is_ok_and(|b| !b.windows(5).any(|w| w == b"%%EOF"))
}

/// Text for a reader to show: plain, or UTF-16 as soon as one letter needs it.
pub(crate) fn pdf_text(s: &str) -> Object {
    if s.is_ascii() {
        return Object::string_literal(s);
    }
    let mut b = vec![0xFE, 0xFF];
    b.extend(s.encode_utf16().flat_map(|u| u.to_be_bytes()));
    Object::String(b, lopdf::StringFormat::Hexadecimal)
}

/// The bytes of a text in the encoding of the built-in PDF fonts.
pub(crate) fn winansi(text: &str) -> Option<Vec<u8>> {
    let (bytes, _, missing) = encoding_rs::WINDOWS_1252.encode(text);
    (!missing && !bytes.iter().any(|b| *b < 0x20)).then(|| bytes.into_owned())
}

/// The page as people see it: turned, and with its corner moved to zero.
pub(crate) struct Frame {
    pub seen_w: f32,
    pub seen_h: f32,
    pub matrix: String,
    /// The same as numbers: from what is seen to what is written.
    pub m: [f32; 6],
}

pub(crate) fn page_frame(doc: &Document, page_id: ObjectId) -> Frame {
    let (x, y, w, h) = [&b"CropBox"[..], b"MediaBox"]
        .iter()
        .filter_map(|k| lookup_inherited(doc, page_id, k))
        .find_map(|b| box_rect(doc, b))
        .unwrap_or((0.0, 0.0, 595.28, 841.89));
    let (seen_w, seen_h, m) = match resolve_page_rotation(doc, page_id) {
        90 => (h, w, [0.0, 1.0, -1.0, 0.0, x + w, y]),
        180 => (w, h, [-1.0, 0.0, 0.0, -1.0, x + w, y + h]),
        270 => (h, w, [0.0, -1.0, 1.0, 0.0, x, y + h]),
        _ => (w, h, [1.0, 0.0, 0.0, 1.0, x, y]),
    };
    Frame {
        seen_w,
        seen_h,
        m,
        matrix: m
            .iter()
            .map(|v| format!("{v:.2}"))
            .collect::<Vec<_>>()
            .join(" "),
    }
}

pub(crate) fn obj_as_f32(o: &Object) -> Option<f32> {
    match o {
        Object::Real(r) => Some(*r as f32),
        Object::Integer(i) => Some(*i as f32),
        _ => None,
    }
}

pub(crate) fn lookup_inherited<'a>(
    doc: &'a Document,
    mut dict_id: ObjectId,
    key: &[u8],
) -> Option<&'a Object> {
    let mut visited = HashSet::new();
    while visited.insert(dict_id) {
        let Ok(d) = doc.get_dictionary(dict_id) else {
            break;
        };
        if let Ok(val) = d.get(key) {
            return Some(val);
        }
        match d.get(b"Parent") {
            Ok(Object::Reference(pid)) => dict_id = *pid,
            _ => break,
        }
    }
    None
}

fn resolve_box_dims(doc: &Document, box_obj: &Object) -> Option<(f32, f32)> {
    box_rect(doc, box_obj).map(|(_, _, w, h)| (w, h))
}

/// Left, bottom, width, height.
fn box_rect(doc: &Document, box_obj: &Object) -> Option<(f32, f32, f32, f32)> {
    let arr = match box_obj {
        Object::Array(a) => a,
        Object::Reference(rid) => doc.get_object(*rid).ok()?.as_array().ok()?,
        _ => return None,
    };
    if arr.len() < 4 {
        return None;
    }
    let x0 = obj_as_f32(&arr[0])?;
    let y0 = obj_as_f32(&arr[1])?;
    let x1 = obj_as_f32(&arr[2])?;
    let y1 = obj_as_f32(&arr[3])?;
    let w = (x1 - x0).abs();
    let h = (y1 - y0).abs();
    if w > 1.0 && h > 1.0 {
        Some((x0.min(x1), y0.min(y1), w, h))
    } else {
        None
    }
}

fn resolve_page_dimensions(doc: &Document, page_id: ObjectId) -> (f32, f32) {
    if let Some(cb) = lookup_inherited(doc, page_id, b"CropBox") {
        if let Some(dims) = resolve_box_dims(doc, cb) {
            return dims;
        }
    }
    if let Some(mb) = lookup_inherited(doc, page_id, b"MediaBox") {
        if let Some(dims) = resolve_box_dims(doc, mb) {
            return dims;
        }
    }
    (595.28, 841.89)
}

fn resolve_page_rotation(doc: &Document, page_id: ObjectId) -> i32 {
    if let Some(rot_obj) = lookup_inherited(doc, page_id, b"Rotate") {
        let raw = match rot_obj {
            Object::Integer(i) => *i as i32,
            Object::Reference(rid) => doc
                .get_object(*rid)
                .ok()
                .and_then(|o| o.as_i64().ok())
                .unwrap_or(0) as i32,
            _ => 0,
        };
        return raw.rem_euclid(360);
    }
    0
}

fn decode_pdf_string(obj: &Object) -> Option<String> {
    let bytes: &[u8] = match obj {
        Object::String(b, _) => b.as_slice(),
        Object::Name(n) => n.as_slice(),
        _ => return None,
    };
    if bytes.is_empty() {
        return None;
    }
    let decoded = if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        let u16s: Vec<u16> = bytes[2..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_be_bytes(*c))
            .collect();
        String::from_utf16_lossy(&u16s)
    } else if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let u16s: Vec<u16> = bytes[2..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes(*c))
            .collect();
        String::from_utf16_lossy(&u16s)
    } else {
        // Older programs write one byte for a letter: "Perché" is no UTF-8.
        match std::str::from_utf8(bytes) {
            Ok(t) => t.to_string(),
            Err(_) => encoding_rs::WINDOWS_1252.decode(bytes).0.into_owned(),
        }
    };
    let trimmed = decoded.trim_matches('\0').trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn extract_metadata_fields(doc: &Document) -> PdfMetadataFields {
    let mut fields = PdfMetadataFields::default();

    if let Ok(cat) = doc.catalog() {
        if cat.has(b"Metadata") {
            fields.has_xmp_metadata = true;
        }
    }

    let info_dict_opt: Option<&Dictionary> = match doc.trailer.get(b"Info") {
        Ok(Object::Reference(id)) => doc.get_dictionary(*id).ok(),
        Ok(Object::Dictionary(d)) => Some(d),
        _ => None,
    };

    if let Some(info) = info_dict_opt {
        let get_str = |key: &[u8]| -> Option<String> {
            let val = info.get(key).ok()?;
            match val {
                Object::Reference(rid) => doc.get_object(*rid).ok().and_then(decode_pdf_string),
                other => decode_pdf_string(other),
            }
        };

        fields.title = get_str(b"Title");
        fields.author = get_str(b"Author");
        fields.subject = get_str(b"Subject");
        fields.keywords = get_str(b"Keywords");
        fields.creator = get_str(b"Creator");
        fields.producer = get_str(b"Producer");
        fields.creation_date = get_str(b"CreationDate");
        fields.mod_date = get_str(b"ModDate");

        let standard: [&[u8]; 8] = [
            b"Title",
            b"Author",
            b"Subject",
            b"Keywords",
            b"Creator",
            b"Producer",
            b"CreationDate",
            b"ModDate",
        ];
        for (k, v) in info.iter() {
            if !standard.contains(&k.as_slice()) && decode_pdf_string(v).is_some() {
                fields
                    .custom_keys
                    .push(String::from_utf8_lossy(k).into_owned());
            }
        }
    }

    let mut count = 0usize;
    for opt in [
        &fields.title,
        &fields.author,
        &fields.subject,
        &fields.keywords,
        &fields.creator,
        &fields.producer,
        &fields.creation_date,
        &fields.mod_date,
    ] {
        if opt.is_some() {
            count += 1;
        }
    }
    count += fields.custom_keys.len();
    if fields.has_xmp_metadata {
        count += 1;
    }
    fields.total_populated_fields = count;
    fields
}

/// Deep-clone an Object graph from `src_doc` into `dst_doc`, memoized per source document so
/// shared fonts, XObjects, and color spaces are copied only once and cyclic references terminate cleanly.
fn clone_pdf_object_into(
    src_doc: &Document,
    obj: &Object,
    dst_doc: &mut Document,
    memo: &mut HashMap<ObjectId, ObjectId>,
    skip_page_tree_ids: &HashSet<ObjectId>,
) -> Object {
    match obj {
        Object::Reference(src_id) => {
            // Pages of the new document are in here from the start, so a link
            // to page 5 finds its page again.
            if let Some(&mapped) = memo.get(src_id) {
                return Object::Reference(mapped);
            }
            if skip_page_tree_ids.contains(src_id) {
                return Object::Null;
            }
            let placeholder_id = dst_doc.new_object_id();
            memo.insert(*src_id, placeholder_id);
            dst_doc.objects.insert(placeholder_id, Object::Null);

            let cloned = if let Ok(src_target) = src_doc.get_object(*src_id) {
                clone_pdf_object_into(src_doc, src_target, dst_doc, memo, skip_page_tree_ids)
            } else {
                Object::Null
            };
            dst_doc.objects.insert(placeholder_id, cloned);
            Object::Reference(placeholder_id)
        }
        Object::Array(arr) => Object::Array(
            arr.iter()
                .map(|item| clone_pdf_object_into(src_doc, item, dst_doc, memo, skip_page_tree_ids))
                .collect(),
        ),
        Object::Dictionary(dict) => {
            let mut new_dict = Dictionary::new();
            for (k, v) in dict.iter() {
                new_dict.set(
                    k.clone(),
                    clone_pdf_object_into(src_doc, v, dst_doc, memo, skip_page_tree_ids),
                );
            }
            Object::Dictionary(new_dict)
        }
        Object::Stream(stream) => {
            let mut new_dict = Dictionary::new();
            for (k, v) in stream.dict.iter() {
                new_dict.set(
                    k.clone(),
                    clone_pdf_object_into(src_doc, v, dst_doc, memo, skip_page_tree_ids),
                );
            }
            Object::Stream(
                Stream::new(new_dict, stream.content.clone())
                    .with_compression(stream.allows_compression),
            )
        }
        primitive => primitive.clone(),
    }
}

fn collect_page_tree_ids(doc: &Document) -> HashSet<ObjectId> {
    let mut ids = HashSet::new();
    for (&oid, obj) in &doc.objects {
        if let Ok(d) = obj.as_dict() {
            if let Ok(t) = d.get(b"Type").and_then(|o| o.as_name()) {
                if t == b"Pages" || t == b"Page" || t == b"Catalog" {
                    ids.insert(oid);
                }
            }
        }
    }
    ids
}

/// Form fields on the copied pages stay fields that can be filled in. Signature
/// fields stay as a picture: a signature covers the document it was made for.
fn carry_form(
    order: &[&String],
    docs: &HashMap<String, Document>,
    memos: &mut HashMap<String, HashMap<ObjectId, ObjectId>>,
    skip: &HashMap<String, HashSet<ObjectId>>,
    out: &mut Document,
) -> Option<Object> {
    let mut fields: Vec<Object> = Vec::new();
    let mut form = Dictionary::new();
    for name in order {
        let src = docs.get(*name)?;
        let Some(old) = src
            .catalog()
            .ok()
            .and_then(|c| c.get(b"AcroForm").ok())
            .and_then(|f| match f {
                Object::Reference(id) => src.get_dictionary(*id).ok(),
                Object::Dictionary(d) => Some(d),
                _ => None,
            })
        else {
            continue;
        };
        let list = match old.get(b"Fields") {
            Ok(Object::Array(a)) => a.clone(),
            Ok(Object::Reference(id)) => src
                .get_object(*id)
                .ok()
                .and_then(|o| o.as_array().ok())
                .cloned()
                .unwrap_or_default(),
            _ => Vec::new(),
        };
        let memo = memos.get_mut(*name)?;
        let before = fields.len();
        for f in list {
            let Object::Reference(id) = f else { continue };
            let signed = src
                .get_dictionary(id)
                .ok()
                .and_then(|d| d.get(b"FT").ok())
                .and_then(|t| t.as_name().ok())
                .is_some_and(|t| t == b"Sig");
            // Only fields that came along with one of the pages.
            if let (Some(new), false) = (memo.get(&id), signed) {
                fields.push(Object::Reference(*new));
            }
        }
        if fields.len() > before {
            for k in [&b"DR"[..], b"DA", b"Q"] {
                if let (false, Ok(v)) = (form.has(k), old.get(k)) {
                    let v = clone_pdf_object_into(src, v, out, memo, &skip[*name]);
                    form.set(k.to_vec(), v);
                }
            }
        }
    }
    if fields.is_empty() {
        return None;
    }
    form.set("Fields", fields);
    Some(Object::Dictionary(form))
}

fn build_lossless_assembled_pdf(
    placements: &[&PdfPagePlacement],
    doc_cache: &HashMap<String, Document>,
    dst_path: &Path,
) -> NexusResult<()> {
    let mut out_doc = Document::with_version("1.5");
    let out_pages_id = out_doc.new_object_id();
    let mut kids: Vec<Object> = Vec::with_capacity(placements.len());

    let mut memos: HashMap<String, HashMap<ObjectId, ObjectId>> = HashMap::new();
    let mut skip_sets: HashMap<String, HashSet<ObjectId>> = HashMap::new();
    let mut pages_lookup: HashMap<String, std::collections::BTreeMap<u32, ObjectId>> =
        HashMap::new();

    for p in placements {
        if !pages_lookup.contains_key(&p.source_path) {
            let d = doc_cache.get(&p.source_path).ok_or_else(|| {
                NexusError::Internal("Cached source PDF missing during assembly.".into())
            })?;
            pages_lookup.insert(p.source_path.clone(), d.get_pages());
            skip_sets.insert(p.source_path.clone(), collect_page_tree_ids(d));
            memos.insert(p.source_path.clone(), HashMap::new());
        }
    }

    // The addresses of the new pages, before anything is copied. A page that is
    // used twice is the target of links only once.
    let mut new_ids: Vec<ObjectId> = Vec::with_capacity(placements.len());
    for p in placements {
        let id = out_doc.new_object_id();
        new_ids.push(id);
        if let Some(old) = pages_lookup[&p.source_path].get(&p.page_number) {
            memos
                .get_mut(&p.source_path)
                .unwrap()
                .entry(*old)
                .or_insert(id);
        }
    }

    for (placement, &new_page_id) in placements.iter().zip(&new_ids) {
        let src_doc = doc_cache.get(&placement.source_path).unwrap();
        let pmap = pages_lookup.get(&placement.source_path).unwrap();
        let skip_ids = skip_sets.get(&placement.source_path).unwrap();
        let memo = memos.get_mut(&placement.source_path).unwrap();

        let &src_page_id = pmap.get(&placement.page_number).ok_or_else(|| {
            NexusError::Validation(format!(
                "There is no page {} in {}.",
                placement.page_number,
                file_name(Path::new(&placement.source_path))
            ))
        })?;

        let src_page_dict = src_doc
            .get_dictionary(src_page_id)
            .map_err(|e| NexusError::Conversion(format!("Malformed page dictionary: {}", e)))?;

        let mut new_page = Dictionary::new();
        for (k, v) in src_page_dict.iter() {
            if k.as_slice() == b"Parent" {
                continue;
            }
            new_page.set(
                k.clone(),
                clone_pdf_object_into(src_doc, v, &mut out_doc, memo, skip_ids),
            );
        }

        // Ensure inherited MediaBox / CropBox / Resources / Rotate are materialized on the new page!
        if !new_page.has(b"MediaBox") {
            if let Some(mb) = lookup_inherited(src_doc, src_page_id, b"MediaBox") {
                new_page.set(
                    "MediaBox",
                    clone_pdf_object_into(src_doc, mb, &mut out_doc, memo, skip_ids),
                );
            } else {
                new_page.set(
                    "MediaBox",
                    vec![
                        0.into(),
                        0.into(),
                        Object::Real(595.28),
                        Object::Real(841.89),
                    ],
                );
            }
        }
        if !new_page.has(b"CropBox") {
            if let Some(cb) = lookup_inherited(src_doc, src_page_id, b"CropBox") {
                new_page.set(
                    "CropBox",
                    clone_pdf_object_into(src_doc, cb, &mut out_doc, memo, skip_ids),
                );
            }
        }
        if !new_page.has(b"Resources") {
            if let Some(res) = lookup_inherited(src_doc, src_page_id, b"Resources") {
                new_page.set(
                    "Resources",
                    clone_pdf_object_into(src_doc, res, &mut out_doc, memo, skip_ids),
                );
            } else {
                new_page.set("Resources", Dictionary::new());
            }
        }

        let base_rot = resolve_page_rotation(src_doc, src_page_id);
        let final_rot = (base_rot + placement.extra_rotation_deg).rem_euclid(360);
        if final_rot != 0 {
            new_page.set("Rotate", final_rot as i64);
        } else {
            new_page.remove(b"Rotate");
        }

        new_page.set("Type", "Page");
        new_page.set("Parent", out_pages_id);

        out_doc
            .objects
            .insert(new_page_id, Object::Dictionary(new_page));
        kids.push(new_page_id.into());
    }

    let mut order: Vec<&String> = Vec::new();
    for p in placements {
        if !order.contains(&&p.source_path) {
            order.push(&p.source_path);
        }
    }
    let form = carry_form(&order, doc_cache, &mut memos, &skip_sets, &mut out_doc);

    let count = kids.len() as i64;
    out_doc.objects.insert(
        out_pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => kids,
            "Count" => count,
        }),
    );

    let info_id = out_doc.add_object(dictionary! {
        "Producer" => Object::string_literal("NEXUS PDF Studio Suite"),
    });
    let mut catalog = dictionary! {
        "Type" => "Catalog",
        "Pages" => out_pages_id,
    };
    if let Some(f) = form {
        catalog.set("AcroForm", f);
    }
    let catalog_id = out_doc.add_object(catalog);
    out_doc.trailer.set("Root", catalog_id);
    out_doc.trailer.set("Info", info_id);

    out_doc.prune_objects();
    out_doc.renumber_objects();
    out_doc.save(dst_path)?;
    Ok(())
}

// =============================================================================
// WATERMARK GRAPHICS STREAM HELPERS
// =============================================================================

pub(crate) fn parse_hex_rgb_f32(hex: &str) -> (f32, f32, f32) {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 && clean.is_ascii() {
        let r = u8::from_str_radix(&clean[0..2], 16).unwrap_or(239) as f32 / 255.0;
        let g = u8::from_str_radix(&clean[2..4], 16).unwrap_or(68) as f32 / 255.0;
        let b = u8::from_str_radix(&clean[4..6], 16).unwrap_or(68) as f32 / 255.0;
        (r, g, b)
    } else {
        (0.937, 0.267, 0.267)
    }
}

pub(crate) fn escape_pdf_literal_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 8);
    for b in winansi(raw).unwrap_or_default() {
        match b {
            b'\\' | b'(' | b')' => {
                out.push('\\');
                out.push(b as char);
            }
            0x20..=0x7E => out.push(b as char),
            // Written as a number: the stream itself is UTF-8 and would turn
            // one letter into two wrong ones.
            b => out.push_str(&format!("\\{b:03o}")),
        }
    }
    out
}

/// Width of a text in Helvetica Bold, from the published metrics of the font.
/// The guess used before put long words a few points beside the middle.
pub(crate) fn helvetica_bold_width(text: &str, font_size: f32) -> f32 {
    #[rustfmt::skip]
    const ASCII: [u16; 95] = [
        278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
        556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
        975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
        667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
        333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
        611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
    ];
    // A letter with an accent is as wide as the letter.
    let plain = |c: char| match c {
        'À'..='Å' => 'A',
        'Ç' => 'C',
        'È'..='Ë' => 'E',
        'Ì'..='Ï' => 'I',
        'Ñ' => 'N',
        'Ò'..='Ö' | 'Ø' => 'O',
        'Ù'..='Ü' => 'U',
        'Ý' | 'Ÿ' => 'Y',
        'à'..='å' => 'a',
        'ç' => 'c',
        'è'..='ë' => 'e',
        'ì'..='ï' => 'i',
        'ñ' => 'n',
        'ò'..='ö' | 'ø' => 'o',
        'ù'..='ü' => 'u',
        'ý' | 'ÿ' => 'y',
        'Š' => 'S',
        'š' => 's',
        'Ž' => 'Z',
        'ž' => 'z',
        '‘' | '’' => '\'',
        '…' | '—' | '™' => '@',
        c => c,
    };
    let units: u32 = text
        .chars()
        .map(|c| {
            let i = (plain(c) as u32).wrapping_sub(32) as usize;
            *ASCII.get(i).unwrap_or(&556) as u32
        })
        .sum();
    units as f32 / 1000.0 * font_size
}

fn build_text_watermark_ops(
    pw: f32,
    ph: f32,
    text: &str,
    scale: f32,
    rot_deg: f32,
    rgb: (f32, f32, f32),
    placement: &str,
) -> String {
    let escaped = escape_pdf_literal_text(text);
    let min_side = pw.min(ph);
    let base_font = (min_side * 0.095 * scale).clamp(10.0, 180.0);
    let rad = rot_deg.to_radians();
    let cos_t = rad.cos();
    let sin_t = rad.sin();

    let mut ops = String::from("q /NxWmGS gs ");
    ops.push_str(&format!("{:.3} {:.3} {:.3} rg ", rgb.0, rgb.1, rgb.2));

    let stamp_at = |cx: f32, cy: f32, fsize: f32, theta_cos: f32, theta_sin: f32| -> String {
        let tw = helvetica_bold_width(text, fsize);
        let th = fsize * 0.72;
        format!(
            "q 1 0 0 1 {:.2} {:.2} cm {:.5} {:.5} {:.5} {:.5} 0 0 cm BT /NxWmFont {:.2} Tf {:.2} {:.2} Td ({}) Tj ET Q ",
            cx,
            cy,
            theta_cos,
            theta_sin,
            -theta_sin,
            theta_cos,
            fsize,
            -tw * 0.5,
            -th * 0.5,
            escaped
        )
    };

    match placement {
        "tiled" => {
            let tile_fsize = (base_font * 0.52).clamp(9.0, 72.0);
            let cols = 3;
            let rows = 4;
            for r in 0..rows {
                for c in 0..cols {
                    let cx = pw * ((c as f32 + 0.5) / cols as f32);
                    let cy = ph * ((r as f32 + 0.5) / rows as f32);
                    ops.push_str(&stamp_at(cx, cy, tile_fsize, cos_t, sin_t));
                }
            }
        }
        "header" => {
            let hf_size = (base_font * 0.45).clamp(9.0, 48.0);
            ops.push_str(&stamp_at(
                pw * 0.5,
                ph - (hf_size * 1.35).max(28.0),
                hf_size,
                1.0,
                0.0,
            ));
        }
        "footer" => {
            let hf_size = (base_font * 0.45).clamp(9.0, 48.0);
            ops.push_str(&stamp_at(
                pw * 0.5,
                (hf_size * 1.15).max(24.0),
                hf_size,
                1.0,
                0.0,
            ));
        }
        _ => {
            ops.push_str(&stamp_at(pw * 0.5, ph * 0.5, base_font, cos_t, sin_t));
        }
    }

    ops.push_str("Q\n");
    ops
}

/// The same places and the same size as the typed watermark, with a picture of
/// the words.
#[allow(clippy::too_many_arguments)]
fn build_drawn_text_ops(
    pw: f32,
    ph: f32,
    text: &str,
    lw: u32,
    lh: u32,
    scale: f32,
    rot_deg: f32,
    placement: &str,
) -> String {
    let base = (pw.min(ph) * 0.095 * scale).clamp(10.0, 180.0);
    // Capitals are 0.72 of the font size; letters of other scripts are close.
    let size = |font: f32| {
        let h = font * 0.95;
        let w = h * lw as f32 / lh.max(1) as f32;
        let most = helvetica_bold_width(text, font).max(pw * 0.9);
        let k = (most / w).min(1.0);
        (w * k, h * k)
    };
    let (sin, cos) = rot_deg.to_radians().sin_cos();
    let stamp = |cx: f32, cy: f32, (w, h): (f32, f32), c: f32, s: f32| {
        format!(
            "q 1 0 0 1 {cx:.2} {cy:.2} cm {c:.5} {s:.5} {:.5} {c:.5} 0 0 cm {w:.2} 0 0 {h:.2} {:.2} {:.2} cm /NxWmLogo Do Q ",
            -s,
            -w / 2.0,
            -h / 2.0
        )
    };
    let mut ops = String::from("q /NxWmGS gs ");
    match placement {
        "tiled" => {
            let s = size((base * 0.52).clamp(9.0, 72.0));
            for r in 0..4 {
                for c in 0..3 {
                    ops += &stamp(
                        pw * (c as f32 + 0.5) / 3.0,
                        ph * (r as f32 + 0.5) / 4.0,
                        s,
                        cos,
                        sin,
                    );
                }
            }
        }
        "header" | "footer" => {
            let f = (base * 0.45).clamp(9.0, 48.0);
            let y = if placement == "header" {
                ph - (f * 1.35).max(28.0)
            } else {
                (f * 1.15).max(24.0)
            };
            ops += &stamp(pw / 2.0, y, size(f), 1.0, 0.0);
        }
        _ => ops += &stamp(pw / 2.0, ph / 2.0, size(base), cos, sin),
    }
    ops + "Q\n"
}

fn build_logo_watermark_ops(
    pw: f32,
    ph: f32,
    lw: u32,
    lh: u32,
    scale: f32,
    rot_deg: f32,
    placement: &str,
) -> String {
    let aspect = (lw as f32) / (lh.max(1) as f32);
    let target_w = (pw.min(ph) * 0.34 * scale).clamp(24.0, pw * 0.92);
    let target_h = target_w / aspect;
    let rad = rot_deg.to_radians();
    let cos_t = rad.cos();
    let sin_t = rad.sin();

    let stamp_logo = |cx: f32, cy: f32, dw: f32, dh: f32, tc: f32, ts: f32| -> String {
        format!(
            "q 1 0 0 1 {:.2} {:.2} cm {:.5} {:.5} {:.5} {:.5} 0 0 cm {:.2} 0 0 {:.2} {:.2} {:.2} cm /NxWmLogo Do Q ",
            cx,
            cy,
            tc,
            ts,
            -ts,
            tc,
            dw,
            dh,
            -dw * 0.5,
            -dh * 0.5
        )
    };

    let mut ops = String::from("q /NxWmGS gs ");
    match placement {
        "tiled" => {
            let dw = target_w * 0.52;
            let dh = target_h * 0.52;
            for r in 0..3 {
                for c in 0..2 {
                    let cx = pw * ((c as f32 + 0.5) / 2.0);
                    let cy = ph * ((r as f32 + 0.5) / 3.0);
                    ops.push_str(&stamp_logo(cx, cy, dw, dh, cos_t, sin_t));
                }
            }
        }
        "header" => {
            let dw = target_w * 0.5;
            let dh = target_h * 0.5;
            ops.push_str(&stamp_logo(
                pw * 0.5,
                ph - dh * 0.8 - 18.0,
                dw,
                dh,
                1.0,
                0.0,
            ));
        }
        "footer" => {
            let dw = target_w * 0.5;
            let dh = target_h * 0.5;
            ops.push_str(&stamp_logo(pw * 0.5, dh * 0.8 + 18.0, dw, dh, 1.0, 0.0));
        }
        _ => {
            ops.push_str(&stamp_logo(
                pw * 0.5,
                ph * 0.5,
                target_w,
                target_h,
                cos_t,
                sin_t,
            ));
        }
    }
    ops.push_str("Q\n");
    ops
}

/// A picture as an object of the file, with what is see-through in it.
pub(crate) fn picture_object(doc: &mut Document, img: &image::DynamicImage) -> NexusResult<ObjectId> {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let (mut rgb, mut alpha) = (Vec::with_capacity((w * h * 3) as usize), Vec::with_capacity((w * h) as usize));
    for p in rgba.pixels() {
        rgb.extend_from_slice(&p.0[..3]);
        alpha.push(p[3]);
    }
    let pack = |raw: &[u8]| -> std::io::Result<Vec<u8>> {
        let mut z = ZlibEncoder::new(Vec::new(), Compression::best());
        z.write_all(raw)?;
        z.finish()
    };
    let head = |space: &str| {
        dictionary! {
            "Type" => "XObject", "Subtype" => "Image", "Width" => i64::from(w), "Height" => i64::from(h),
            "ColorSpace" => space, "BitsPerComponent" => 8, "Filter" => "FlateDecode",
        }
    };
    let mut dict = head("DeviceRGB");
    if alpha.iter().any(|a| *a < 255) {
        let mask = doc.add_object(Stream::new(head("DeviceGray"), pack(&alpha)?).with_compression(false));
        dict.set("SMask", mask);
    }
    Ok(doc.add_object(Stream::new(dict, pack(&rgb)?).with_compression(false)))
}

/// Puts what was drawn over (or under) a page, with the fonts and pictures it needs, without touching those of another page.
pub(crate) fn draw_on_page(doc: &mut Document, page_id: ObjectId, needs: &[(&str, String, ObjectId)], ops: String) -> NexusResult<()> {
    let own = |doc: &Document, o: Option<Object>| -> Dictionary {
        match o {
            Some(Object::Dictionary(d)) => d,
            Some(Object::Reference(r)) => doc.get_dictionary(r).cloned().unwrap_or_default(),
            _ => Dictionary::new(),
        }
    };
    let mut res = own(doc, lookup_inherited(doc, page_id, b"Resources").cloned());
    for (kind, name, id) in needs {
        let mut d = own(doc, res.get(kind.as_bytes()).ok().cloned());
        d.set(name.as_str(), *id);
        res.set(*kind, d);
    }
    let before: Vec<Object> = match doc.get_dictionary(page_id).map_err(|e| NexusError::Conversion(e.to_string()))?.get(b"Contents").cloned() {
        Ok(Object::Reference(c)) => match doc.get_object(c) {
            Ok(Object::Array(a)) => a.clone(),
            _ => vec![Object::Reference(c)],
        },
        Ok(Object::Array(a)) => a,
        Ok(Object::Stream(s)) => vec![Object::Reference(doc.add_object(s))],
        _ => vec![],
    };
    let mut z = ZlibEncoder::new(Vec::new(), Compression::best());
    z.write_all(ops.as_bytes())?;
    let new = doc.add_object(Stream::new(dictionary! { "Filter" => "FlateDecode" }, z.finish()?).with_compression(false));
    // What the page itself changes (a turn, a colour) ends before ours begins.
    let q = doc.add_object(Stream::new(dictionary! {}, b"q\n".to_vec()));
    let mut all = vec![Object::Reference(q)];
    all.extend(before);
    all.push(Object::Reference(new));
    let page = doc.get_dictionary_mut(page_id).map_err(|e| NexusError::Conversion(e.to_string()))?;
    page.set("Resources", res);
    page.set("Contents", Object::Array(all));
    Ok(())
}

fn attach_watermark_to_page(
    doc: &mut Document,
    page_id: ObjectId,
    q_save_id: ObjectId,
    wm_stream_id: ObjectId,
    gs_id: ObjectId,
    wm_font_id: Option<ObjectId>,
    wm_logo_id: Option<ObjectId>,
) -> NexusResult<()> {
    // Materialize inherited Resources if needed so we don't mutate another page's shared Resources unexpectedly
    let inherited_res = lookup_inherited(doc, page_id, b"Resources").cloned();
    let mut res_dict: Dictionary = match inherited_res {
        Some(Object::Dictionary(d)) => d,
        Some(Object::Reference(rid)) => doc
            .get_dictionary(rid)
            .cloned()
            .unwrap_or_else(|_| Dictionary::new()),
        _ => Dictionary::new(),
    };

    // Inject /ExtGState -> /NxWmGS
    let mut ext_gs: Dictionary = match res_dict.get(b"ExtGState") {
        Ok(Object::Dictionary(d)) => d.clone(),
        Ok(Object::Reference(rid)) => doc
            .get_dictionary(*rid)
            .cloned()
            .unwrap_or_else(|_| Dictionary::new()),
        _ => Dictionary::new(),
    };
    ext_gs.set("NxWmGS", gs_id);
    res_dict.set("ExtGState", ext_gs);

    // Inject /Font -> /NxWmFont
    if let Some(fid) = wm_font_id {
        let mut fonts: Dictionary = match res_dict.get(b"Font") {
            Ok(Object::Dictionary(d)) => d.clone(),
            Ok(Object::Reference(rid)) => doc
                .get_dictionary(*rid)
                .cloned()
                .unwrap_or_else(|_| Dictionary::new()),
            _ => Dictionary::new(),
        };
        fonts.set("NxWmFont", fid);
        res_dict.set("Font", fonts);
    }

    // Inject /XObject -> /NxWmLogo
    if let Some(lid) = wm_logo_id {
        let mut xobjs: Dictionary = match res_dict.get(b"XObject") {
            Ok(Object::Dictionary(d)) => d.clone(),
            Ok(Object::Reference(rid)) => doc
                .get_dictionary(*rid)
                .cloned()
                .unwrap_or_else(|_| Dictionary::new()),
            _ => Dictionary::new(),
        };
        xobjs.set("NxWmLogo", lid);
        res_dict.set("XObject", xobjs);
    }

    // Wrap existing page Contents in [q_save_id, ...existing..., wm_stream_id]
    let existing_contents: Vec<Object> = {
        let pdict = doc
            .get_dictionary(page_id)
            .map_err(|e| NexusError::Conversion(format!("Missing page dictionary: {}", e)))?;
        match pdict.get(b"Contents") {
            Ok(Object::Reference(cid)) => {
                // Note: a /Contents reference can point to either a Stream OR an Array of Stream references!
                match doc.get_object(*cid) {
                    Ok(Object::Array(arr)) => arr.clone(),
                    _ => vec![Object::Reference(*cid)],
                }
            }
            Ok(Object::Array(arr)) => arr.clone(),
            Ok(Object::Stream(s)) => {
                let sid = doc.add_object(s.clone());
                vec![Object::Reference(sid)]
            }
            _ => Vec::new(),
        }
    };

    let mut new_contents = Vec::with_capacity(existing_contents.len() + 2);
    new_contents.push(Object::Reference(q_save_id));
    new_contents.extend(existing_contents);
    new_contents.push(Object::Reference(wm_stream_id));

    let pdict_mut = doc
        .get_dictionary_mut(page_id)
        .map_err(|e| NexusError::Conversion(format!("Unable to update page dictionary: {}", e)))?;
    pdict_mut.set("Resources", res_dict);
    pdict_mut.set("Contents", Object::Array(new_contents));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compressor::{ImagesToPdfRequest, PdfImagePageInput};
    use image::{Rgba, RgbaImage};
    use tempfile::tempdir;

    fn make_sample_pdf_with_metadata(path: &Path, pages: usize, author: &str) {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
        });
        let mut kids = Vec::new();
        for idx in 1..=pages {
            let content = format!("BT /F1 18 Tf 72 720 Td (Sample PDF Page {}) Tj ET\n", idx);
            let stream_id = doc.add_object(Stream::new(dictionary! {}, content.into_bytes()));
            let page_id = doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
                "Resources" => dictionary! {
                    "Font" => dictionary! { "F1" => font_id },
                },
                "Contents" => stream_id,
            });
            kids.push(page_id.into());
        }
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids,
                "Count" => pages as i64,
            }),
        );
        let xmp_id = doc.add_object(Stream::new(
            dictionary! { "Type" => "Metadata", "Subtype" => "XML" },
            b"<x:xmpmeta>secret-author-trace</x:xmpmeta>".to_vec(),
        ));
        let info_id = doc.add_object(dictionary! {
            "Title" => Object::string_literal("Internal Draft Spec"),
            "Author" => Object::string_literal(author),
            "Creator" => Object::string_literal("HiddenWordProcessor 14.2"),
            "Producer" => Object::string_literal("LegacyPDFEngine"),
            "Keywords" => Object::string_literal("confidential, internal"),
        });
        let cat_id = doc.add_object(dictionary! {
            "Type" => "Catalog",
            "Pages" => pages_id,
            "Metadata" => xmp_id,
        });
        doc.trailer.set("Root", cat_id);
        doc.trailer.set("Info", info_id);
        doc.save(path).unwrap();
    }

    #[test]
    fn a_pdf_without_pages_or_cut_half_way_is_told() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.pdf");
        let mut doc = Document::with_version("1.5");
        let none = doc
            .add_object(lopdf::dictionary! { "Type" => "Pages", "Kids" => vec![], "Count" => 0 });
        let root = doc.add_object(lopdf::dictionary! { "Type" => "Catalog", "Pages" => none });
        doc.trailer.set("Root", root);
        doc.save(&p).unwrap();
        assert!(open_pdf(&p).unwrap_err().to_string().contains("no pages"));
        assert!(!is_damaged(&p));
        let whole = std::fs::read(&p).unwrap();
        std::fs::write(&p, &whole[..whole.len() - 12]).unwrap();
        assert!(is_damaged(&p));
        std::fs::write(&p, b"ciao").unwrap();
        let said = open_pdf(&p).unwrap_err().to_string();
        assert!(
            said.contains("not a PDF") && !said.contains("parse"),
            "{said}"
        );
    }

    #[tokio::test]
    async fn pdf_studio_inspect_merge_split_watermark_and_scrub_pipeline() {
        let dir = tempdir().unwrap();
        let db = Database::open(&dir.path().join("studio.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.path().to_path_buf()));
        let logger = StructuredLogger::new();
        let studio = PdfStudioManager::new(
            db.clone(),
            settings.clone(),
            logger.clone(),
            dir.path().to_path_buf(),
        );
        let comp = CompressorManager::new(db, settings, logger, dir.path().to_path_buf());

        let pdf_a = dir.path().join("doc_a.pdf");
        let pdf_b = dir.path().join("doc_b.pdf");
        make_sample_pdf_with_metadata(&pdf_a, 3, "Alice Researcher");
        make_sample_pdf_with_metadata(&pdf_b, 2, "Bob Architect");

        // 1. Inspect PDF & hidden metadata
        let info_a = studio
            .inspect_pdf(pdf_a.to_str().unwrap(), Some("doc_a.pdf".into()))
            .await
            .unwrap();
        assert_eq!(info_a.page_count, 3);
        assert_eq!(info_a.metadata.author.as_deref(), Some("Alice Researcher"));
        assert!(info_a.metadata.has_xmp_metadata);
        assert!(info_a.metadata.total_populated_fields >= 6);

        // 2. Merge & reorder pages across doc_a and doc_b (deleting doc_a page 2, rotating doc_b page 1)
        let merged = studio
            .merge_or_split_pdfs(PdfMergeSplitRequest {
                pages: vec![
                    PdfPagePlacement {
                        source_path: pdf_a.to_string_lossy().into_owned(),
                        page_number: 3,
                        extra_rotation_deg: 0,
                    },
                    PdfPagePlacement {
                        source_path: pdf_b.to_string_lossy().into_owned(),
                        page_number: 1,
                        extra_rotation_deg: 90,
                    },
                    PdfPagePlacement {
                        source_path: pdf_a.to_string_lossy().into_owned(),
                        page_number: 1,
                        extra_rotation_deg: 0,
                    },
                    PdfPagePlacement {
                        source_path: pdf_b.to_string_lossy().into_owned(),
                        page_number: 2,
                        extra_rotation_deg: 0,
                    },
                ],
                export_mode: "merge_single".into(),
                range_expr: None,
                output_filename: Some("Combined-Report".into()),
            })
            .await
            .unwrap();
        assert!(!merged.is_zip_bundle);
        assert_eq!(merged.total_pages_exported, 4);
        let merged_inspect = studio
            .inspect_pdf(&merged.primary_output_path, None)
            .await
            .unwrap();
        assert_eq!(merged_inspect.page_count, 4);
        assert_eq!(merged_inspect.pages[1].rotation_deg, 90);

        // 3. Split custom ranges ("1-2, 4") into separate PDFs + ZIP bundle
        let split_res = studio
            .merge_or_split_pdfs(PdfMergeSplitRequest {
                pages: (1..=4)
                    .map(|p| PdfPagePlacement {
                        source_path: merged.primary_output_path.clone(),
                        page_number: p,
                        extra_rotation_deg: 0,
                    })
                    .collect(),
                export_mode: "split_ranges".into(),
                range_expr: Some("1-2, 4".into()),
                output_filename: Some("Split-Packet".into()),
            })
            .await
            .unwrap();
        assert!(split_res.is_zip_bundle);
        assert_eq!(split_res.parts.len(), 2);
        assert_eq!(split_res.parts[0].page_count, 2);
        assert_eq!(split_res.parts[1].page_count, 1);
        assert!(Path::new(&split_res.primary_output_path).exists());

        // 4. Watermark (diagonal text) + Strip hidden metadata
        let wm_text_res = studio
            .watermark_and_clean(PdfWatermarkCleanRequest {
                source_path: pdf_a.to_string_lossy().into_owned(),
                display_name: Some("doc_a.pdf".into()),
                output_filename: Some("Sanitized-Spec".into()),
                watermark_enabled: true,
                watermark_type: "text".into(),
                text: Some("CONFIDENTIAL".into()),
                logo_staged_path: None,
                opacity: 0.25,
                rotation_deg: -38.0,
                scale: 1.0,
                color_hex: "#EF4444".into(),
                placement: "center".into(),
                page_range: None,
                strip_metadata: true,
                clean_title: None,
                clean_author: None,
            })
            .await
            .unwrap();
        assert_eq!(wm_text_res.watermarked_pages, 3);
        assert!(wm_text_res.scrubbed_fields_count >= 6);
        assert_eq!(wm_text_res.metadata_after.total_populated_fields, 0);
        assert!(!wm_text_res.metadata_after.has_xmp_metadata);
        assert!(wm_text_res.metadata_after.author.is_none());

        // 5. Logo watermark with RGBA alpha transparency + Bundle exported images + Direct PDF compression
        let logo_path = dir.path().join("stamp.png");
        let mut logo_img = RgbaImage::new(80, 40);
        for y in 0..40 {
            for x in 0..80 {
                logo_img.put_pixel(
                    x,
                    y,
                    Rgba([30, 100, 240, if (x + y) % 2 == 0 { 200 } else { 0 }]),
                );
            }
        }
        logo_img.save(&logo_path).unwrap();

        let wm_logo_res = studio
            .watermark_and_clean(PdfWatermarkCleanRequest {
                source_path: pdf_b.to_string_lossy().into_owned(),
                display_name: Some("doc_b.pdf".into()),
                output_filename: Some("Logo-Stamped".into()),
                watermark_enabled: true,
                watermark_type: "image".into(),
                text: None,
                logo_staged_path: Some(logo_path.to_string_lossy().into_owned()),
                opacity: 0.4,
                rotation_deg: -25.0,
                scale: 1.1,
                color_hex: "#3B82F6".into(),
                placement: "tiled".into(),
                page_range: None,
                strip_metadata: true,
                clean_title: Some("Public Release".into()),
                clean_author: None,
            })
            .await
            .unwrap();
        assert_eq!(wm_logo_res.watermarked_pages, 2);
        assert_eq!(
            wm_logo_res.metadata_after.title.as_deref(),
            Some("Public Release")
        );
        assert!(wm_logo_res.metadata_after.author.is_none());

        // Direct compression on an image-heavy PDF
        let big_img_path = dir.path().join("photo_page.png");
        let mut big_img = RgbaImage::new(900, 900);
        for y in 0..900 {
            for x in 0..900 {
                big_img.put_pixel(x, y, Rgba([(x % 255) as u8, (y % 255) as u8, 140, 255]));
            }
        }
        big_img.save(&big_img_path).unwrap();
        let uncomp_pdf = comp
            .images_to_pdf(ImagesToPdfRequest {
                images: vec![PdfImagePageInput {
                    path: big_img_path.to_string_lossy().into_owned(),
                    rotation_deg: 0,
                    page_pt: None,
                }],
                output_filename: Some("Uncompressed-Scan".into()),
                page_size: "a4".into(),
                orientation: "portrait".into(),
                margin_pt: 18.0,
                compress: false,
                compression_preset: None,
                draft: false,
            })
            .await
            .unwrap();

        let comp_res = studio
            .compress_pdf_direct(PdfCompressDirectRequest {
                source_path: uncomp_pdf.output_path,
                display_name: Some("Uncompressed-Scan.pdf".into()),
                preset: "smallest_size".into(),
            })
            .await
            .unwrap();
        assert!(comp_res.compressed_bytes < comp_res.original_bytes);
        assert!(comp_res.reduction_pct > 10.0);

        // Bundle exported images
        let bundle = studio
            .bundle_exported_images(PdfBundleImagesRequest {
                source_name: "doc_a.pdf".into(),
                format: "png".into(),
                dpi: 300,
                images: vec![RenderedPdfPageInput {
                    page_number: 1,
                    staged_path: logo_path.to_string_lossy().into_owned(),
                    width_px: 80,
                    height_px: 40,
                }],
            })
            .await
            .unwrap();
        assert_eq!(bundle.image_count, 1);
        assert!(Path::new(&bundle.zip_output_path).exists());
        assert!(Path::new(&bundle.items[0].output_path).exists());
    }

    fn studio(dir: &Path) -> PdfStudioManager {
        let db = Database::open(&dir.join("t.db")).unwrap();
        let settings = Arc::new(SettingsManager::new(db.clone(), dir.to_path_buf()));
        let mut s = settings.get().unwrap();
        s.conversion_output_dir = dir.join("out").to_string_lossy().into_owned();
        settings.save(&s).unwrap();
        PdfStudioManager::new(db, settings, StructuredLogger::new(), dir.to_path_buf())
    }

    fn stamp(src: &Path, text: &str) -> PdfWatermarkCleanRequest {
        PdfWatermarkCleanRequest {
            source_path: src.to_string_lossy().into_owned(),
            display_name: Some("Relazione finale.pdf".into()),
            output_filename: None,
            watermark_enabled: true,
            watermark_type: "text".into(),
            text: Some(text.into()),
            logo_staged_path: None,
            opacity: 1.0,
            rotation_deg: 0.0,
            scale: 1.0,
            color_hex: "#FF0000".into(),
            placement: "header".into(),
            page_range: None,
            strip_metadata: false,
            clean_title: None,
            clean_author: None,
        }
    }

    fn streams(path: &str) -> String {
        let doc = Document::load(path).unwrap();
        let mut all = String::new();
        for id in doc.get_pages().values() {
            all += &String::from_utf8_lossy(&doc.get_page_content(*id));
        }
        all
    }

    #[test]
    fn ranges_are_read_the_way_people_write_them() {
        let pages = |e: &str| {
            parse_page_ranges(e, 9).map(|g| g.into_iter().map(|x| x.1).collect::<Vec<_>>())
        };
        assert_eq!(pages("1–3; 5").unwrap(), [vec![1, 2, 3], vec![5]]);
        assert_eq!(
            pages("8-, -2, 3-1").unwrap(),
            [vec![8, 9], vec![1, 2], vec![3, 2, 1]]
        );
        assert!(pages("10").unwrap_err().to_string().contains("no page 10"));
        assert!(pages("uno").unwrap_err().to_string().contains("uno"));
        assert!(pages("-").is_err() && pages(" ").is_err());
    }

    #[tokio::test]
    async fn the_mark_stands_upright_on_a_turned_page_and_writes_accents() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("a.pdf");
        make_sample_pdf_with_metadata(&src, 1, "Zoë");
        // A scan stored lying down, its corner away from zero.
        let mut doc = Document::load(&src).unwrap();
        let page = doc.get_pages()[&1];
        let d = doc.get_dictionary_mut(page).unwrap();
        d.set("Rotate", 90);
        d.set(
            "MediaBox",
            vec![10.into(), 20.into(), 610.into(), 420.into()],
        );
        doc.save(&src).unwrap();
        let st = studio(dir.path());
        let r = st
            .watermark_and_clean(stamp(&src, "PERCHÉ 25 €"))
            .await
            .unwrap();
        assert_eq!(r.filename, "Relazione finale with watermark.pdf");
        let s = streams(&r.output_path);
        assert!(s.contains("q 0.00 1.00 -1.00 0.00 610.00 20.00 cm"), "{s}");
        assert!(s.contains("PERCH\\311 25 \\200"), "{s}");
        // Seen on screen it is 400 wide and 600 high, so "header" is near 600.
        assert!(s.contains("q 1 0 0 1 200.00 572.00 cm"), "{s}");
        let again = st.watermark_and_clean(stamp(&src, "x")).await.unwrap();
        assert_eq!(again.filename, "Relazione finale with watermark (2).pdf");
        assert!(st.watermark_and_clean(stamp(&src, "  ")).await.is_err());
        // The old way to write "ë" is one byte.
        assert_eq!(
            decode_pdf_string(&Object::String(
                b"Zo\xEB".to_vec(),
                lopdf::StringFormat::Literal
            ))
            .unwrap(),
            "Zoë"
        );
        assert_eq!(
            decode_pdf_string(&pdf_text("Città – 日本")).unwrap(),
            "Città – 日本"
        );
    }

    #[tokio::test]
    async fn joined_pages_keep_links_forms_and_oddly_named_fonts() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("a.pdf");
        make_sample_pdf_with_metadata(&src, 3, "A");
        let mut doc = Document::load(&src).unwrap();
        let pages = doc.get_pages();
        let font = doc.add_object(
            dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Courier" },
        );
        let field = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Widget", "FT" => "Tx", "T" => Object::string_literal("name"),
            "Rect" => vec![0.into(), 0.into(), 90.into(), 20.into()], "P" => pages[&1],
        });
        let link = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Link", "Rect" => vec![0.into(), 0.into(), 9.into(), 9.into()],
            "Dest" => vec![pages[&3].into(), "Fit".into()],
        });
        let d = doc.get_dictionary_mut(pages[&1]).unwrap();
        d.set("Annots", vec![field.into(), link.into()]);
        d.get_mut(b"Resources")
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .set("Font", dictionary! { "P" => font });
        let cat = doc.catalog_mut().unwrap();
        cat.set("AcroForm", dictionary! { "Fields" => vec![field.into()], "DA" => Object::string_literal("/Helv 0 Tf") });
        doc.save(&src).unwrap();

        let place = |n| PdfPagePlacement {
            source_path: src.to_string_lossy().into_owned(),
            page_number: n,
            extra_rotation_deg: 0,
        };
        let st = studio(dir.path());
        let r = st
            .merge_or_split_pdfs(PdfMergeSplitRequest {
                pages: vec![place(3), place(1)],
                export_mode: "merge_single".into(),
                range_expr: None,
                output_filename: Some("Progetto v1.2".into()),
            })
            .await
            .unwrap();
        assert_eq!(r.primary_filename, "Progetto v1.2.pdf");
        let out = Document::load(&r.primary_output_path).unwrap();
        let pages = out.get_pages();
        let two = out.get_dictionary(pages[&2]).unwrap();
        assert!(
            two.get(b"Resources")
                .unwrap()
                .as_dict()
                .unwrap()
                .get(b"Font")
                .unwrap()
                .as_dict()
                .unwrap()
                .has(b"P")
        );
        let notes = two.get(b"Annots").unwrap().as_array().unwrap();
        let link = out
            .get_dictionary(notes[1].as_reference().unwrap())
            .unwrap();
        assert_eq!(
            link.get(b"Dest").unwrap().as_array().unwrap()[0]
                .as_reference()
                .unwrap(),
            pages[&1],
            "page 3 is page 1 now"
        );
        let form = out
            .catalog()
            .unwrap()
            .get(b"AcroForm")
            .unwrap()
            .as_dict()
            .unwrap();
        assert_eq!(
            form.get(b"Fields").unwrap().as_array().unwrap()[0],
            notes[0]
        );

        let r = st
            .merge_or_split_pdfs(PdfMergeSplitRequest {
                pages: vec![place(1), place(2), place(3)],
                export_mode: "split_ranges".into(),
                range_expr: Some("1-2, 3".into()),
                output_filename: Some("Parti".into()),
            })
            .await
            .unwrap();
        let names: Vec<_> = r.parts.iter().map(|p| p.filename.as_str()).collect();
        assert_eq!(
            names,
            ["Parti part 1, pages 1-2.pdf", "Parti part 2, page 3.pdf"]
        );
        assert_eq!(r.primary_filename, "Parti.zip");
    }

    #[test]
    fn words_are_measured_like_the_font_draws_them() {
        assert_eq!(helvetica_bold_width("CONFIDENTIAL", 1000.0), 7444.0);
        assert_eq!(
            helvetica_bold_width("PERCHÉ", 10.0),
            helvetica_bold_width("PERCHE", 10.0)
        );
    }
}
