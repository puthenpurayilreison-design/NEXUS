import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  Download,
  Eye,
  FileCheck2,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderArchive,
  GripVertical,
  Image as ImageIcon,
  Images,
  Layers,
  Minimize2,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  ShieldCheck,
  Sparkles,
  Square,
  Stamp,
  Trash2,
  Type,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import {
  formatBytes,
  getFileUrl,
  nexusRpc,
  stageWorkspaceFile,
  triggerBrowserDownload,
} from '../api/client';
import {
  AnimatedTabViewport,
  Badge,
  GlassButton,
  GlassCard,
  SectionHeader,
  SegmentedGlassBar,
} from '../components/GlassUI';
import { NexusSlider } from '../components/NexusSlider';
import {
  CompressionPreset,
  ImagesToPdfResult,
  ModuleId,
  PdfCompressDirectResult,
  PdfImagesExportResult,
  PdfInspectResult,
  PdfMergeSplitResult,
  PdfPagePlacement,
  PdfStudioHistoryItem,
  PdfStudioTabId,
  PdfWatermarkCleanResult,
  RenderedPdfPageInput,
} from '../types/nexus';
import {
  loadPdfDocument,
  parsePageRangeSpec,
  RenderedPageThumbnail,
  renderAllPdfThumbnails,
  renderPdfPageHighDpi,
  renderPdfPageThumbnail,
} from '../utils/pdfRenderer';

interface StagedImageItem {
  uid: string;
  file: File;
  name: string;
  sizeBytes: number;
  previewUrl: string;
  rotationDeg: number;
  widthPx?: number;
  heightPx?: number;
  stagedPath?: string;
}

interface LoadedPdfDoc {
  docUid: string;
  file: File;
  name: string;
  sizeBytes: number;
  stagedPath: string;
  colorClass: string;
  inspect: PdfInspectResult;
  thumbnails: RenderedPageThumbnail[];
}

interface MergeWorkspacePage {
  uid: string;
  docUid: string;
  docName: string;
  docColorClass: string;
  sourcePath: string;
  pageNumber: number; // 1-based inside source doc
  widthPt: number;
  heightPt: number;
  baseRotationDeg: number;
  extraRotationDeg: number;
  thumbnailDataUrl: string;
}

const DOC_BADGE_COLORS = [
  'bg-blue-500/20 text-blue-300 border-blue-500/35',
  'bg-cyan-500/20 text-cyan-300 border-cyan-500/35',
  'bg-indigo-500/20 text-indigo-300 border-indigo-500/35',
  'bg-emerald-500/20 text-emerald-300 border-emerald-500/35',
  'bg-amber-500/20 text-amber-300 border-amber-500/35',
];

const WATERMARK_PRESETS = ['CONFIDENTIAL', 'DRAFT', 'DO NOT COPY', 'INTERNAL ONLY', 'APPROVED'];

const WATERMARK_COLORS = [
  { label: 'Slate', hex: '#64748B' },
  { label: 'Crimson', hex: '#EF4444' },
  { label: 'Royal Blue', hex: '#2563EB' },
  { label: 'Cyan', hex: '#06B6D4' },
  { label: 'Amber', hex: '#F59E0B' },
  { label: 'Pure White', hex: '#F8FAFC' },
];

type StudioPipelineState = 'ready' | 'processing' | 'complete';

function triggerFileDownload(pathStr: string, filename: string) {
  triggerBrowserDownload(pathStr, filename);
}

export const PdfStudio: React.FC<{
  onNavigate?: (m: ModuleId) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  initialTab?: PdfStudioTabId;
}> = ({ onNavigate, notify, initialTab = 'compress' }) => {
  const [activeTab, setActiveTab] = useState<PdfStudioTabId>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [pipelineState, setPipelineState] = useState<StudioPipelineState>('ready');
  const [pipelineLabel, setPipelineLabel] = useState<string>('Ready');
  const [previewModal, setPreviewModal] = useState<{ path: string; name: string } | null>(null);
  const [studioHistory, setStudioHistory] = useState<PdfStudioHistoryItem[]>([]);

  // =========================================================================
  // TAB 1: PDF COMPRESSION STATE
  // =========================================================================
  const [compressQueue, setCompressQueue] = useState<
    {
      uid: string;
      file: File;
      stagedPath?: string;
      inspect?: PdfInspectResult;
      thumbUrl?: string;
      status: 'ready' | 'compressing' | 'done' | 'error';
      result?: PdfCompressDirectResult;
      error?: string;
    }[]
  >([]);
  const [compressPreset, setCompressPreset] = useState<CompressionPreset>('balanced');
  const [compressDragActive, setCompressDragActive] = useState(false);
  const [compressBusy, setCompressBusy] = useState(false);
  const compressInputRef = useRef<HTMLInputElement | null>(null);

  // =========================================================================
  // TAB 2: IMAGES TO PDF STATE (Preserves & upgrades all ImagesToPdf features)
  // =========================================================================
  const [images, setImages] = useState<StagedImageItem[]>([]);
  const [imgDragActive, setImgDragActive] = useState(false);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [pageSize, setPageSize] = useState<'fit' | 'a4' | 'letter'>('a4');
  const [orientation, setOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [marginPt, setMarginPt] = useState<number>(24);
  const [imgCompress, setImgCompress] = useState<boolean>(true);
  const [imgPreset, setImgPreset] = useState<CompressionPreset>('balanced');
  const [imgOutputName, setImgOutputName] = useState<string>('');
  const [imgBuilding, setImgBuilding] = useState<boolean>(false);
  const [imgBuildStep, setImgBuildStep] = useState<string>('');
  const [imgResult, setImgResult] = useState<ImagesToPdfResult | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);

  // =========================================================================
  // TAB 3: MERGE & SPLIT PDFS STATE
  // =========================================================================
  const [mergeDocs, setMergeDocs] = useState<LoadedPdfDoc[]>([]);
  const [mergePages, setMergePages] = useState<MergeWorkspacePage[]>([]);
  const [mergeLoadingText, setMergeLoadingText] = useState<string>('');
  const [mergeDragActive, setMergeDragActive] = useState(false);
  const [mergePageDragIdx, setMergePageDragIdx] = useState<number | null>(null);
  const [mergePageOverIdx, setMergePageOverIdx] = useState<number | null>(null);
  const [mergeExportMode, setMergeExportMode] = useState<
    'single_pdf' | 'split_ranges' | 'split_every_page'
  >('single_pdf');
  const [mergeRangeSpec, setMergeRangeSpec] = useState<string>('');
  const [mergeOutputName, setMergeOutputName] = useState<string>('');
  const [mergeBusy, setMergeBusy] = useState<boolean>(false);
  const [mergeResult, setMergeResult] = useState<PdfMergeSplitResult | null>(null);
  const [zoomThumb, setZoomThumb] = useState<{ title: string; url: string } | null>(null);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);

  // =========================================================================
  // TAB 4: PDF TO IMAGES STATE
  // =========================================================================
  const [p2iFile, setP2iFile] = useState<File | null>(null);
  const [p2iThumbs, setP2iThumbs] = useState<RenderedPageThumbnail[]>([]);
  const [p2iSelected, setP2iSelected] = useState<Set<number>>(new Set());
  const [p2iRangeInput, setP2iRangeInput] = useState<string>('');
  const [p2iFormat, setP2iFormat] = useState<'png' | 'jpg' | 'webp'>('png');
  const [p2iDpi, setP2iDpi] = useState<number>(300);
  const [p2iQuality, setP2iQuality] = useState<number>(92);
  const [p2iLoadingThumbs, setP2iLoadingThumbs] = useState<boolean>(false);
  const [p2iExporting, setP2iExporting] = useState<boolean>(false);
  const [p2iProgressPct, setP2iProgressPct] = useState<number>(0);
  const [p2iProgressLabel, setP2iProgressLabel] = useState<string>('');
  const [p2iDragActive, setP2iDragActive] = useState<boolean>(false);
  const [p2iResult, setP2iResult] = useState<PdfImagesExportResult | null>(null);
  const p2iInputRef = useRef<HTMLInputElement | null>(null);

  // =========================================================================
  // TAB 5: WATERMARK & METADATA CLEANER STATE
  // =========================================================================
  const [wmFile, setWmFile] = useState<File | null>(null);
  const [wmStagedPath, setWmStagedPath] = useState<string>('');
  const [wmInspect, setWmInspect] = useState<PdfInspectResult | null>(null);
  const [wmPage1Thumb, setWmPage1Thumb] = useState<RenderedPageThumbnail | null>(null);
  const [wmLoadingDoc, setWmLoadingDoc] = useState<boolean>(false);
  const [wmDragActive, setWmDragActive] = useState<boolean>(false);
  const [wmMode, setWmMode] = useState<'text' | 'image' | 'none'>('text');
  const [wmText, setWmText] = useState<string>('CONFIDENTIAL');
  const [wmLogoFile, setWmLogoFile] = useState<File | null>(null);
  const [wmLogoPreview, setWmLogoPreview] = useState<string>('');
  const [wmLogoStagedPath, setWmLogoStagedPath] = useState<string>('');
  const [wmOpacity, setWmOpacity] = useState<number>(28);
  const [wmRotationDeg, setWmRotationDeg] = useState<number>(45);
  const [wmScalePct, setWmScalePct] = useState<number>(100);
  const [wmColorHex, setWmColorHex] = useState<string>('#EF4444');
  const [wmPosition, setWmPosition] = useState<'center' | 'tile' | 'header' | 'footer'>('center');
  const [wmPageRange, setWmPageRange] = useState<string>('');
  const [wmStripMetadata, setWmStripMetadata] = useState<boolean>(true);
  const [wmCleanTitle, setWmCleanTitle] = useState<string>('');
  const [wmCleanAuthor, setWmCleanAuthor] = useState<string>('');
  const [wmOutputName, setWmOutputName] = useState<string>('');
  const [wmBusy, setWmBusy] = useState<boolean>(false);
  const [wmResult, setWmResult] = useState<PdfWatermarkCleanResult | null>(null);
  const wmInputRef = useRef<HTMLInputElement | null>(null);
  const wmLogoInputRef = useRef<HTMLInputElement | null>(null);

  // Track active blob object URLs so all backing memory is released on unmount
  const imagesRef = useRef<StagedImageItem[]>(images);
  imagesRef.current = images;
  const wmLogoPreviewRef = useRef<string>(wmLogoPreview);
  wmLogoPreviewRef.current = wmLogoPreview;

  useEffect(() => {
    return () => {
      imagesRef.current.forEach((it) => {
        if (it.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(it.previewUrl);
      });
      if (wmLogoPreviewRef.current?.startsWith('blob:')) {
        URL.revokeObjectURL(wmLogoPreviewRef.current);
      }
    };
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const [studioHist, legacyImgHist] = await Promise.all([
        nexusRpc<PdfStudioHistoryItem[]>('pdf_studio_history').catch(() => []),
        nexusRpc<ImagesToPdfResult[]>('pdf_images_history').catch(() => []),
      ]);
      const combined: PdfStudioHistoryItem[] = [...studioHist];
      for (const item of legacyImgHist) {
        if (!combined.some((c) => c.output_path === item.output_path)) {
          combined.push({
            id: item.id,
            tool: 'images_to_pdf',
            filename: item.filename,
            output_path: item.output_path,
            input_bytes: item.total_input_bytes,
            output_bytes: item.output_pdf_bytes,
            page_count: item.page_count,
            summary: `${item.page_count} page(s) • ${item.page_size.toUpperCase()}`,
            created_at: item.created_at,
          });
        }
      }
      setStudioHistory(combined.slice(0, 16));
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Keep pipeline status synchronized when switching tabs
  const switchTab = (nextTab: PdfStudioTabId) => {
    setActiveTab(nextTab);
    setPipelineState('ready');
    setPipelineLabel('Ready');
  };

  // =========================================================================
  // HANDLERS — TAB 1: PDF COMPRESSION
  // =========================================================================
  const addCompressFiles = async (fileList: FileList | File[]) => {
    const pdfs = Array.from(fileList).filter(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    if (pdfs.length === 0) {
      notify('Please select one or more PDF files (.pdf)', 'error');
      return;
    }

    setPipelineState('processing');
    setPipelineLabel('Inspecting PDF...');

    for (const file of pdfs) {
      const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setCompressQueue((prev) => [...prev, { uid, file, status: 'ready' }]);

      try {
        const uploaded = await stageWorkspaceFile(file);
        const inspect = await nexusRpc<PdfInspectResult>('pdf_inspect', {
          staged_path: uploaded.staged_path,
          display_name: file.name,
        });
        let thumbUrl: string | undefined;
        try {
          const doc = await loadPdfDocument(file);
          const t = await renderPdfPageThumbnail(doc, 1, 180);
          thumbUrl = t.thumbnailDataUrl;
          await doc.destroy();
        } catch {
          // optional preview thumbnail
        }
        setCompressQueue((prev) =>
          prev.map((q) =>
            q.uid === uid ? { ...q, stagedPath: uploaded.staged_path, inspect, thumbUrl } : q
          )
        );
      } catch (e) {
        setCompressQueue((prev) =>
          prev.map((q) => (q.uid === uid ? { ...q, status: 'error', error: String(e) } : q))
        );
      }
    }

    setPipelineState('ready');
    setPipelineLabel('Ready to Compress');
  };

  const runCompressQueue = async () => {
    const actionable = compressQueue.filter((q) => q.status !== 'compressing');
    if (actionable.length === 0) return;

    setCompressBusy(true);
    setPipelineState('processing');
    let okCount = 0;

    for (let i = 0; i < compressQueue.length; i++) {
      const item = compressQueue[i];
      setPipelineLabel(`Compressing ${i + 1} of ${compressQueue.length}...`);
      setCompressQueue((prev) =>
        prev.map((q) => (q.uid === item.uid ? { ...q, status: 'compressing', error: undefined } : q))
      );

      try {
        let stagedPath = item.stagedPath;
        if (!stagedPath) {
          const up = await stageWorkspaceFile(item.file);
          stagedPath = up.staged_path;
        }
        const res = await nexusRpc<PdfCompressDirectResult>('pdf_compress_direct', {
          source_path: stagedPath,
          display_name: item.file.name,
          preset: compressPreset,
        });
        okCount += 1;
        setCompressQueue((prev) =>
          prev.map((q) =>
            q.uid === item.uid ? { ...q, stagedPath, status: 'done', result: res } : q
          )
        );
      } catch (e) {
        setCompressQueue((prev) =>
          prev.map((q) =>
            q.uid === item.uid ? { ...q, status: 'error', error: String(e) } : q
          )
        );
      }
    }

    setCompressBusy(false);
    setPipelineState(okCount > 0 ? 'complete' : 'ready');
    setPipelineLabel(okCount > 0 ? 'Compression Complete' : 'Ready');
    if (okCount > 0) {
      notify(`Compressed ${okCount} PDF file(s) with ${compressPreset.replace('_', ' ')} preset`, 'success');
      loadHistory();
    }
  };

  // =========================================================================
  // HANDLERS — TAB 2: IMAGES TO PDF
  // =========================================================================
  const addImageFiles = (fileList: FileList | File[]) => {
    const arr = Array.from(fileList).filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      return (
        f.type.startsWith('image/') ||
        ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'tiff', 'tif', 'ico'].includes(ext)
      );
    });
    if (arr.length === 0) {
      notify('Please select JPG, PNG, WebP, BMP, GIF, or TIFF image files.', 'error');
      return;
    }

    const created: StagedImageItem[] = arr.map((f) => {
      const uid = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const previewUrl = URL.createObjectURL(f);
      const item: StagedImageItem = {
        uid,
        file: f,
        name: f.name,
        sizeBytes: f.size,
        previewUrl,
        rotationDeg: 0,
      };
      const img = new Image();
      img.onload = () => {
        img.onload = null;
        img.onerror = null;
        if (!imagesRef.current.some((it) => it.uid === uid)) return;
        setImages((prev) =>
          prev.map((p) =>
            p.uid === uid ? { ...p, widthPx: img.naturalWidth, heightPx: img.naturalHeight } : p
          )
        );
      };
      img.onerror = () => {
        img.onload = null;
        img.onerror = null;
      };
      img.src = previewUrl;
      return item;
    });

    setImages((prev) => {
      const next = [...prev, ...created];
      setPipelineLabel(`${next.length} Images Ready`);
      return next;
    });
    setImgResult(null);
    setPipelineState('ready');
  };

  const removeImageAt = (idx: number) => {
    setImages((prev) => {
      const copy = [...prev];
      const [removed] = copy.splice(idx, 1);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return copy;
    });
  };

  const moveImageItem = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= images.length) return;
    setImages((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
  };

  const rotateImageAt = (idx: number) => {
    setImages((prev) =>
      prev.map((img, i) =>
        i === idx ? { ...img, rotationDeg: (img.rotationDeg + 90) % 360 } : img
      )
    );
  };

  const clearAllImages = () => {
    images.forEach((img) => {
      if (img.previewUrl) URL.revokeObjectURL(img.previewUrl);
    });
    setImages([]);
    setImgResult(null);
  };

  const buildPdfFromImages = async () => {
    if (images.length === 0) return;
    setImgBuilding(true);
    setImgResult(null);
    setPipelineState('processing');

    try {
      const stagedPaths: string[] = [];
      for (let i = 0; i < images.length; i++) {
        const item = images[i];
        if (item.stagedPath) {
          stagedPaths.push(item.stagedPath);
        } else {
          setImgBuildStep(`Uploading image ${i + 1} of ${images.length}...`);
          setPipelineLabel(`Staging ${i + 1}/${images.length}...`);
          const uploaded = await stageWorkspaceFile(item.file);
          stagedPaths.push(uploaded.staged_path);
          setImages((prev) =>
            prev.map((p) => (p.uid === item.uid ? { ...p, stagedPath: uploaded.staged_path } : p))
          );
        }
      }

      setImgBuildStep(`Building ${images.length}-page PDF document...`);
      setPipelineLabel('Generating PDF...');
      const rotations = images.map((img) => img.rotationDeg);
      const res = await nexusRpc<ImagesToPdfResult>('pdf_images_merge', {
        images: stagedPaths.map((path, idx) => ({
          path,
          rotation_deg: rotations[idx] ?? 0,
        })),
        output_filename: imgOutputName.trim() || null,
        page_size: pageSize,
        orientation,
        margin_pt: marginPt,
        compress: imgCompress,
        compression_preset: imgPreset,
      });

      setImgResult(res);
      setPipelineState('complete');
      setPipelineLabel('PDF Ready');
      notify(`Created ${res.filename} (${res.page_count} pages • ${formatBytes(res.output_pdf_bytes)})`, 'success');
      loadHistory();
    } catch (e) {
      setPipelineState('ready');
      setPipelineLabel('Ready');
      notify(`Images-to-PDF failed: ${e}`, 'error');
    } finally {
      setImgBuilding(false);
      setImgBuildStep('');
    }
  };

  // =========================================================================
  // HANDLERS — TAB 3: MERGE & SPLIT PDFS
  // =========================================================================
  const addMergePdfFiles = async (fileList: FileList | File[]) => {
    const pdfs = Array.from(fileList).filter(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    if (pdfs.length === 0) {
      notify('Please select one or more PDF files (.pdf)', 'error');
      return;
    }

    setPipelineState('processing');
    setMergeResult(null);

    const existingDocCount = mergeDocs.length;
    for (let dIdx = 0; dIdx < pdfs.length; dIdx++) {
      const file = pdfs[dIdx];
      const docUid = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const colorClass = DOC_BADGE_COLORS[(existingDocCount + dIdx) % DOC_BADGE_COLORS.length];

      try {
        setMergeLoadingText(`Staging & rendering pages from "${file.name}"...`);
        setPipelineLabel(`Rendering ${file.name}...`);
        const uploaded = await stageWorkspaceFile(file);
        const inspect = await nexusRpc<PdfInspectResult>('pdf_inspect', {
          staged_path: uploaded.staged_path,
          display_name: file.name,
        });
        const rendered = await renderAllPdfThumbnails(file, 260, (done, total) => {
          setMergeLoadingText(`Rendering "${file.name}" page ${done} of ${total}...`);
        });

        const loadedDoc: LoadedPdfDoc = {
          docUid,
          file,
          name: file.name,
          sizeBytes: file.size,
          stagedPath: uploaded.staged_path,
          colorClass,
          inspect,
          thumbnails: rendered.pages,
        };

        const docPages: MergeWorkspacePage[] = rendered.pages.map((p) => ({
          uid: `${docUid}-p${p.pageNumber}-${Math.random().toString(36).slice(2, 6)}`,
          docUid,
          docName: file.name,
          docColorClass: colorClass,
          sourcePath: uploaded.staged_path,
          pageNumber: p.pageNumber,
          widthPt: p.widthPt,
          heightPt: p.heightPt,
          baseRotationDeg: p.rotationDeg,
          extraRotationDeg: 0,
          thumbnailDataUrl: p.thumbnailDataUrl,
        }));

        setMergeDocs((prev) => [...prev, loadedDoc]);
        setMergePages((prev) => [...prev, ...docPages]);
      } catch (e) {
        notify(`Could not inspect "${file.name}": ${e}`, 'error');
      }
    }

    setMergeLoadingText('');
    setPipelineState('ready');
    setPipelineLabel('Pages Ready');
  };

  const removeMergeDoc = (docUid: string) => {
    setMergeDocs((prev) => prev.filter((d) => d.docUid !== docUid));
    setMergePages((prev) => prev.filter((p) => p.docUid !== docUid));
    setMergeResult(null);
  };

  const resetMergePagesFromDocs = () => {
    const rebuilt: MergeWorkspacePage[] = [];
    for (const doc of mergeDocs) {
      for (const p of doc.thumbnails) {
        rebuilt.push({
          uid: `${doc.docUid}-p${p.pageNumber}-${Math.random().toString(36).slice(2, 6)}`,
          docUid: doc.docUid,
          docName: doc.name,
          docColorClass: doc.colorClass,
          sourcePath: doc.stagedPath,
          pageNumber: p.pageNumber,
          widthPt: p.widthPt,
          heightPt: p.heightPt,
          baseRotationDeg: p.rotationDeg,
          extraRotationDeg: 0,
          thumbnailDataUrl: p.thumbnailDataUrl,
        });
      }
    }
    setMergePages(rebuilt);
    setMergeRangeSpec('');
    setMergeResult(null);
  };

  const moveMergePage = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= mergePages.length) return;
    setMergePages((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
    setMergeResult(null);
  };

  const rotateMergePage = (idx: number) => {
    setMergePages((prev) =>
      prev.map((p, i) =>
        i === idx ? { ...p, extraRotationDeg: (p.extraRotationDeg + 90) % 360 } : p
      )
    );
    setMergeResult(null);
  };

  const deleteMergePage = (idx: number) => {
    setMergePages((prev) => prev.filter((_, i) => i !== idx));
    setMergeResult(null);
  };

  const mergeRangeValidation = useMemo(() => {
    return parsePageRangeSpec(mergeRangeSpec, mergePages.length);
  }, [mergeRangeSpec, mergePages.length]);

  const mergeHighlightedSet = useMemo(() => {
    return new Set(mergeRangeValidation.pages);
  }, [mergeRangeValidation.pages]);

  const runMergeOrSplit = async () => {
    if (mergePages.length === 0) return;
    if (mergeRangeValidation.error) {
      notify(mergeRangeValidation.error, 'error');
      return;
    }

    setMergeBusy(true);
    setMergeResult(null);
    setPipelineState('processing');
    setPipelineLabel(
      mergeExportMode === 'single_pdf' ? 'Merging PDF Pages...' : 'Splitting PDF Ranges...'
    );

    try {
      const placements: PdfPagePlacement[] = mergePages.map((p) => ({
        source_path: p.sourcePath,
        page_number: p.pageNumber,
        extra_rotation_deg: p.extraRotationDeg,
      }));

      const backendMode =
        mergeExportMode === 'split_ranges'
          ? 'split_ranges'
          : mergeExportMode === 'split_every_page'
            ? 'split_each_page'
            : 'merge_single';

      const res = await nexusRpc<PdfMergeSplitResult>('pdf_merge_split', {
        pages: placements,
        range_expr: mergeRangeSpec.trim() || null,
        export_mode: backendMode,
        output_filename: mergeOutputName.trim() || null,
      });

      setMergeResult(res);
      setPipelineState('complete');
      setPipelineLabel('Export Complete');
      notify(
        `Exported ${res.primary_filename} (${res.total_pages_exported} page${
          res.total_pages_exported === 1 ? '' : 's'
        })`,
        'success'
      );
      loadHistory();
    } catch (e) {
      setPipelineState('ready');
      setPipelineLabel('Ready');
      notify(`Merge & Split failed: ${e}`, 'error');
    } finally {
      setMergeBusy(false);
    }
  };

  // =========================================================================
  // HANDLERS — TAB 4: PDF TO IMAGES
  // =========================================================================
  const handleSelectP2iPdf = async (fileList: FileList | File[]) => {
    const pdf = Array.from(fileList).find(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    if (!pdf) {
      notify('Please choose a valid PDF file (.pdf)', 'error');
      return;
    }

    setP2iFile(pdf);
    setP2iThumbs([]);
    setP2iResult(null);
    setP2iRangeInput('');
    setP2iLoadingThumbs(true);
    setPipelineState('processing');
    setPipelineLabel('Rendering Page Thumbnails...');

    try {
      const rendered = await renderAllPdfThumbnails(pdf, 260, (done, total) => {
        setPipelineLabel(`Thumbnails ${done}/${total}...`);
      });
      setP2iThumbs(rendered.pages);
      setP2iSelected(new Set(rendered.pages.map((p) => p.pageNumber)));
      setPipelineState('ready');
      setPipelineLabel(`${rendered.pageCount} Pages Ready`);
    } catch (e) {
      setPipelineState('ready');
      setPipelineLabel('Ready');
      notify(`Failed to render PDF pages: ${e}`, 'error');
    } finally {
      setP2iLoadingThumbs(false);
    }
  };

  const applyP2iRangeString = (spec: string) => {
    setP2iRangeInput(spec);
    if (!spec.trim()) {
      setP2iSelected(new Set(p2iThumbs.map((p) => p.pageNumber)));
      return;
    }
    const parsed = parsePageRangeSpec(spec, p2iThumbs.length);
    if (!parsed.error) {
      setP2iSelected(new Set(parsed.pages));
    }
  };

  const toggleP2iPage = (pageNum: number) => {
    setP2iSelected((prev) => {
      const next = new Set(prev);
      if (next.has(pageNum)) next.delete(pageNum);
      else next.add(pageNum);
      return next;
    });
  };

  const runExportPdfToImages = async () => {
    if (!p2iFile || p2iSelected.size === 0) return;

    const orderedPages = Array.from(p2iSelected).sort((a, b) => a - b);
    setP2iExporting(true);
    setP2iResult(null);
    setP2iProgressPct(4);
    setPipelineState('processing');

    try {
      const doc = await loadPdfDocument(p2iFile);
      const renderedInputs: RenderedPdfPageInput[] = [];

      try {
        for (let i = 0; i < orderedPages.length; i++) {
          const pageNum = orderedPages[i];
          setP2iProgressLabel(
            `Rendering page ${pageNum} (${i + 1} of ${orderedPages.length}) at ${p2iDpi} DPI...`
          );
          setPipelineLabel(`Rendering ${i + 1}/${orderedPages.length}...`);

          const hiRes = await renderPdfPageHighDpi(
            doc,
            pageNum,
            p2iDpi,
            p2iFormat,
            p2iQuality / 100
          );
          const pageFile = new File(
            [hiRes.blob],
            `page_${String(pageNum).padStart(3, '0')}.${hiRes.ext}`,
            { type: hiRes.mimeType }
          );
          const uploaded = await stageWorkspaceFile(pageFile);
          renderedInputs.push({
            page_number: pageNum,
            staged_path: uploaded.staged_path,
            width_px: hiRes.widthPx,
            height_px: hiRes.heightPx,
          });

          setP2iProgressPct(Math.round(((i + 1) / orderedPages.length) * 86));
        }
      } finally {
        await doc.destroy();
      }

      setP2iProgressLabel('Packaging images & building ZIP archive...');
      setPipelineLabel('Bundling ZIP...');
      const bundle = await nexusRpc<PdfImagesExportResult>('pdf_bundle_images', {
        source_name: p2iFile.name,
        format: p2iFormat,
        dpi: p2iDpi,
        images: renderedInputs,
      });

      setP2iProgressPct(100);
      setP2iResult(bundle);
      setPipelineState('complete');
      setPipelineLabel('Images Ready');
      notify(
        `Exported ${bundle.image_count} ${p2iFormat.toUpperCase()} image(s) at ${p2iDpi} DPI`,
        'success'
      );
      loadHistory();
    } catch (e) {
      setPipelineState('ready');
      setPipelineLabel('Ready');
      notify(`PDF to Images export failed: ${e}`, 'error');
    } finally {
      setP2iExporting(false);
      setP2iProgressLabel('');
    }
  };

  // =========================================================================
  // HANDLERS — TAB 5: WATERMARK & METADATA CLEANER
  // =========================================================================
  const handleSelectWatermarkPdf = async (fileList: FileList | File[]) => {
    const pdf = Array.from(fileList).find(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    if (!pdf) {
      notify('Please select a valid PDF file (.pdf)', 'error');
      return;
    }

    setWmFile(pdf);
    setWmResult(null);
    setWmLoadingDoc(true);
    setPipelineState('processing');
    setPipelineLabel('Inspecting Metadata...');

    try {
      const uploaded = await stageWorkspaceFile(pdf);
      setWmStagedPath(uploaded.staged_path);
      const info = await nexusRpc<PdfInspectResult>('pdf_inspect', {
        staged_path: uploaded.staged_path,
        display_name: pdf.name,
      });
      setWmInspect(info);

      try {
        const doc = await loadPdfDocument(pdf);
        const p1 = await renderPdfPageThumbnail(doc, 1, 460);
        setWmPage1Thumb(p1);
        await doc.destroy();
      } catch {
        setWmPage1Thumb(null);
      }

      setPipelineState('ready');
      setPipelineLabel('Ready to Stamp & Clean');
    } catch (e) {
      setPipelineState('ready');
      setPipelineLabel('Ready');
      notify(`Failed to inspect PDF: ${e}`, 'error');
    } finally {
      setWmLoadingDoc(false);
    }
  };

  const handleSelectWatermarkLogo = async (fileList: FileList | File[]) => {
    const img = Array.from(fileList).find((f) => f.type.startsWith('image/'));
    if (!img) {
      notify('Please choose a PNG, JPG, or WebP logo image.', 'error');
      return;
    }
    if (wmLogoPreview) URL.revokeObjectURL(wmLogoPreview);
    const preview = URL.createObjectURL(img);
    setWmLogoFile(img);
    setWmLogoPreview(preview);
    setWmMode('image');
    try {
      const up = await stageWorkspaceFile(img);
      setWmLogoStagedPath(up.staged_path);
    } catch (e) {
      notify(`Failed to upload watermark logo: ${e}`, 'error');
    }
  };

  const runWatermarkAndClean = async () => {
    if (!wmStagedPath || !wmFile) return;
    if (wmMode === 'text' && !wmText.trim() && !wmStripMetadata) {
      notify('Enter watermark text or enable Strip Hidden Metadata.', 'error');
      return;
    }
    if (wmMode === 'image' && !wmLogoStagedPath) {
      notify('Please upload a logo image for Image Watermark mode.', 'error');
      return;
    }

    setWmBusy(true);
    setWmResult(null);
    setPipelineState('processing');
    setPipelineLabel('Stamping & Scrubbing PDF...');

    try {
      const res = await nexusRpc<PdfWatermarkCleanResult>('pdf_watermark_clean', {
        source_path: wmStagedPath,
        display_name: wmFile.name,
        output_filename: wmOutputName.trim() || null,
        watermark_enabled: wmMode !== 'none',
        watermark_type: wmMode === 'image' ? 'image' : 'text',
        text: wmMode === 'text' ? wmText : null,
        logo_staged_path: wmMode === 'image' ? wmLogoStagedPath : null,
        opacity: wmOpacity / 100,
        rotation_deg: wmRotationDeg,
        scale: wmScalePct / 100,
        color_hex: wmColorHex,
        placement: wmPosition === 'tile' ? 'tiled' : wmPosition,
        page_range: wmPageRange.trim() || null,
        strip_metadata: wmStripMetadata,
        clean_title: wmCleanTitle.trim() || null,
        clean_author: wmCleanAuthor.trim() || null,
      });

      setWmResult(res);
      setPipelineState('complete');
      setPipelineLabel('Clean PDF Ready');
      notify(
        `Saved ${res.filename} (${res.watermarked_pages} page(s) stamped • ${res.scrubbed_fields_count} metadata field(s) scrubbed)`,
        'success'
      );
      loadHistory();
    } catch (e) {
      setPipelineState('ready');
      setPipelineLabel('Ready');
      notify(`Watermark & Clean failed: ${e}`, 'error');
    } finally {
      setWmBusy(false);
    }
  };

  const totalInputImageBytes = useMemo(
    () => images.reduce((acc, item) => acc + item.sizeBytes, 0),
    [images]
  );

  return (
    <div
      className="space-y-5 max-w-6xl mx-auto pb-8"
      data-testid="pdf-studio-module"
    >
      {/* Preserve legacy test anchor seamlessly */}
      <div data-testid="images-to-pdf-module" className="contents">
        <SectionHeader
          title="PDF Studio Suite"
          subtitle="100% local vector & raster PDF engine — Compress, Images to PDF, Merge & Split, High-DPI Export & Metadata Scrubber"
          icon={<Layers className="w-5 h-5" />}
          actions={
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge
                tone={
                  pipelineState === 'processing'
                    ? 'cyan'
                    : pipelineState === 'complete'
                      ? 'green'
                      : 'blue'
                }
                pulse={pipelineState === 'processing'}
              >
                {pipelineLabel}
              </Badge>

              {onNavigate && (
                <SegmentedGlassBar<'converter' | 'compressor' | 'images-pdf'>
                  layoutId="pdf-studio-nav-seg"
                  size="sm"
                  ariaLabel="File tools navigation"
                  value="images-pdf"
                  onChange={(next) => onNavigate(next)}
                  options={[
                    {
                      id: 'converter',
                      label: 'Converter',
                      testId: 'pdf-nav-converter',
                      accent: '#0D9488',
                    },
                    {
                      id: 'compressor',
                      label: 'Compressor',
                      testId: 'pdf-nav-compressor',
                      accent: '#0EA5E9',
                    },
                    {
                      id: 'images-pdf',
                      label: 'PDF Studio',
                      testId: 'pdf-nav-self',
                      accent: '#7C3AED',
                    },
                  ]}
                />
              )}
            </div>
          }
        />

        {/* 5-Tool Segmented Liquid Glass Bar with Morphing Active Pill */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedGlassBar<PdfStudioTabId>
            layoutId="pdf-studio-active-subtab"
            value={activeTab}
            onChange={switchTab}
            options={[
              {
                id: 'compress',
                label: 'Compress PDF',
                icon: <Minimize2 className="w-3.5 h-3.5" />,
                badge: compressQueue.length > 0 ? compressQueue.length : undefined,
                testId: 'pdf-tab-compress',
              },
              {
                id: 'images-to-pdf',
                label: 'Images to PDF',
                icon: <FileImage className="w-3.5 h-3.5" />,
                badge: images.length > 0 ? images.length : undefined,
                testId: 'pdf-tab-images-to-pdf',
              },
              {
                id: 'merge-split',
                label: 'Merge & Split',
                icon: <Scissors className="w-3.5 h-3.5" />,
                badge: mergePages.length > 0 ? `${mergePages.length}p` : undefined,
                testId: 'pdf-tab-merge-split',
              },
              {
                id: 'pdf-to-images',
                label: 'PDF to Images',
                icon: <Images className="w-3.5 h-3.5" />,
                badge: p2iThumbs.length > 0 ? `${p2iSelected.size}/${p2iThumbs.length}` : undefined,
                testId: 'pdf-tab-pdf-to-images',
              },
              {
                id: 'watermark-clean',
                label: 'Watermark & Clean',
                icon: <Stamp className="w-3.5 h-3.5" />,
                testId: 'pdf-tab-watermark-clean',
              },
            ]}
          />
        </div>

        {/* Animated Tool Workspace */}
        <AnimatedTabViewport activeKey={activeTab}>
          {/* =============================================================== */}
          {/* SUB-TOOL 1: PDF COMPRESSION                                     */}
          {/* =============================================================== */}
          {activeTab === 'compress' && (
            <motion.div
              key="tab-compress"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-5"
            >
              <div className="lg:col-span-8 space-y-4">
                <input
                  ref={compressInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  multiple
                  data-testid="pdf-compress-file-input"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      addCompressFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setCompressDragActive(true);
                  }}
                  onDragLeave={() => setCompressDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setCompressDragActive(false);
                    if (e.dataTransfer.files?.length) addCompressFiles(e.dataTransfer.files);
                  }}
                  onClick={() => compressInputRef.current?.click()}
                  className={`solid-surface-card rounded-2xl p-7 border-2 border-dashed cursor-pointer transition-all text-center ${
                    compressDragActive
                      ? 'border-cyan-400 bg-cyan-500/10 scale-[1.005]'
                      : 'border-[var(--solid-card-border)] hover:border-sky-400/50'
                  }`}
                >
                  <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-blue-600/25 to-cyan-500/20 border border-sky-400/30 flex items-center justify-center mx-auto mb-3 text-sky-400">
                    <Minimize2 className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    Drop PDF documents here to shrink size without losing text clarity
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    Rebuilds cross-reference streams, prunes unreferenced objects & optimizes embedded rasters locally
                  </p>
                </div>

                {compressQueue.length > 0 && (
                  <GlassCard className="space-y-3" padding="p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        PDF Compression Queue ({compressQueue.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setCompressQueue([])}
                        className="text-xs text-[var(--text-muted)] hover:text-rose-400 transition"
                      >
                        Clear Queue
                      </button>
                    </div>

                    <div className="space-y-2.5">
                      {compressQueue.map((q) => (
                        <div
                          key={q.uid}
                          data-testid={q.result ? 'pdf-compress-result-banner' : undefined}
                          className={`rounded-xl p-3.5 border transition ${
                            q.status === 'done'
                              ? 'border-emerald-500/35 bg-emerald-500/5'
                              : q.status === 'error'
                                ? 'border-rose-500/35 bg-rose-500/5'
                                : 'border-[var(--solid-card-border)] bg-[var(--solid-card-subtle)]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-3.5">
                            {q.thumbUrl ? (
                              <img
                                src={q.thumbUrl}
                                alt={q.file.name}
                                className="w-12 h-16 object-cover rounded-lg border border-[var(--solid-card-border)] bg-white shrink-0"
                              />
                            ) : (
                              <div className="w-12 h-16 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                                <FileText className="w-5 h-5" />
                              </div>
                            )}

                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-sm font-semibold truncate text-[var(--text-primary)]">
                                  {q.result ? q.result.filename : q.file.name}
                                </p>
                                {q.inspect && (
                                  <Badge tone="neutral">
                                    {q.inspect.page_count} page{q.inspect.page_count === 1 ? '' : 's'}
                                  </Badge>
                                )}
                                {q.result && (
                                  <Badge tone={q.result.reduction_pct > 0 ? 'green' : 'cyan'}>
                                    {q.result.reduction_pct > 0
                                      ? `${q.result.reduction_pct.toFixed(1)}% Saved`
                                      : 'Already Optimal'}
                                  </Badge>
                                )}
                              </div>

                              {q.result ? (
                                <div className="mt-1.5 space-y-1.5">
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                                    <span>Original: {formatBytes(q.result.original_bytes)}</span>
                                    <ArrowDownRight className="w-3.5 h-3.5 text-emerald-400" />
                                    <span className="font-semibold text-emerald-400">
                                      Compressed: {formatBytes(q.result.compressed_bytes)}
                                    </span>
                                    <span className="text-[var(--text-muted)]">
                                      ({formatBytes(Math.max(0, q.result.saved_bytes))} saved •{' '}
                                      {q.result.duration_ms}ms)
                                    </span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full glass-track overflow-hidden">
                                    <motion.div
                                      initial={{ width: '100%' }}
                                      animate={{
                                        width: `${Math.max(
                                          8,
                                          Math.min(
                                            100,
                                            100 - Math.max(0, q.result.reduction_pct)
                                          )
                                        )}%`,
                                      }}
                                      transition={{ duration: 0.45, ease: 'easeOut' }}
                                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400"
                                    />
                                  </div>
                                </div>
                              ) : q.error ? (
                                <p className="text-xs text-rose-400 mt-1">{q.error}</p>
                              ) : (
                                <p className="text-xs text-[var(--text-muted)] mt-1">
                                  Original size: {formatBytes(q.file.size)} •{' '}
                                  {q.status === 'compressing' ? 'Compressing streams...' : 'Ready'}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              {q.result && (
                                <>
                                  <GlassButton
                                    size="sm"
                                    variant="secondary"
                                    icon={<Eye className="w-3.5 h-3.5" />}
                                    onClick={() =>
                                      setPreviewModal({
                                        path: q.result!.output_path,
                                        name: q.result!.filename,
                                      })
                                    }
                                  >
                                    Preview
                                  </GlassButton>
                                  <GlassButton
                                    size="sm"
                                    data-testid="pdf-compress-download-btn"
                                    icon={<Download className="w-3.5 h-3.5" />}
                                    onClick={() =>
                                      triggerFileDownload(
                                        q.result!.output_path,
                                        q.result!.filename
                                      )
                                    }
                                  >
                                    Download
                                  </GlassButton>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setCompressQueue((prev) => prev.filter((x) => x.uid !== q.uid))
                                }
                                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400"
                                title="Remove"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </GlassCard>
                )}
              </div>

              <div className="lg:col-span-4">
                <GlassCard className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      One-Click Compression Preset
                    </h3>
                    <Badge tone="cyan">Vector Text Safe</Badge>
                  </div>

                  <div className="space-y-2">
                    {(
                      [
                        {
                          id: 'high_quality',
                          label: 'High Quality',
                          sub: '220 DPI embedded images • Print-crisp fidelity',
                          est: '~20–35% smaller',
                        },
                        {
                          id: 'balanced',
                          label: 'Balanced (Recommended)',
                          sub: '150 DPI images + Flate stream recompression',
                          est: '~40–65% smaller',
                        },
                        {
                          id: 'smallest_size',
                          label: 'Smallest Size',
                          sub: 'Measured ladder to 1080px/q42-class images, streams pruned — text & links preserved',
                          est: '~60–85% smaller',
                        },
                      ] as const
                    ).map((p) => {
                      const active = compressPreset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          data-testid={`pdf-preset-${p.id}`}
                          onClick={() => setCompressPreset(p.id)}
                          className={`w-full text-left p-3.5 rounded-xl border transition-all ${
                            active
                              ? 'border-sky-400/60 bg-sky-500/12 shadow-sm'
                              : 'border-[var(--solid-card-border)] hover:border-[var(--glass-border-strong)] bg-[var(--solid-card-subtle)]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-[var(--text-primary)]">
                              {p.label}
                            </span>
                            <span className="text-[10px] font-semibold text-sky-400">{p.est}</span>
                          </div>
                          <p className="text-[11px] text-[var(--text-secondary)] mt-1">{p.sub}</p>
                        </button>
                      );
                    })}
                  </div>

                  <GlassButton
                    className="w-full"
                    size="lg"
                    variant="primary"
                    data-testid="run-pdf-compress-btn"
                    loading={compressBusy}
                    disabled={compressQueue.length === 0}
                    icon={<Zap className="w-4 h-4" />}
                    onClick={runCompressQueue}
                  >
                    {compressQueue.length <= 1
                      ? 'Compress PDF Now'
                      : `Compress ${compressQueue.length} PDFs`}
                  </GlassButton>
                </GlassCard>
              </div>
            </motion.div>
          )}

          {/* =============================================================== */}
          {/* SUB-TOOL 2: IMAGES TO PDF (Preserved + Upgraded)                */}
          {/* =============================================================== */}
          {activeTab === 'images-to-pdf' && (
            <motion.div
              key="tab-images-to-pdf"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-5"
            >
              <div className="lg:col-span-8 space-y-4">
                <input
                  ref={imgInputRef}
                  type="file"
                  multiple
                  accept="image/*,.jpg,.jpeg,.png,.webp,.bmp,.gif,.tiff,.tif"
                  data-testid="images-pdf-file-input"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      addImageFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />

                <div
                  data-testid="images-pdf-dropzone"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setImgDragActive(true);
                  }}
                  onDragLeave={() => setImgDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setImgDragActive(false);
                    if (e.dataTransfer.files?.length) addImageFiles(e.dataTransfer.files);
                  }}
                  onClick={() => imgInputRef.current?.click()}
                  className={`solid-surface-card rounded-2xl p-6 border-2 border-dashed cursor-pointer transition-all text-center ${
                    imgDragActive
                      ? 'border-cyan-400 bg-cyan-500/10 scale-[1.005]'
                      : 'border-[var(--solid-card-border)] hover:border-sky-400/50'
                  }`}
                >
                  <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-blue-600/25 to-indigo-500/20 border border-sky-400/30 flex items-center justify-center mx-auto mb-2.5 text-sky-400">
                    <UploadCloud className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    Drop JPG, PNG, WebP, BMP, GIF, or TIFF images here — or click to browse
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    Drag page cards below to reorder, rotate 90°, and export as a lightweight PDF
                  </p>
                </div>

                {images.length > 0 && (
                  <GlassCard className="space-y-3.5" padding="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge tone="cyan">
                          {images.length} {images.length === 1 ? 'Page' : 'Pages'}
                        </Badge>
                        <span className="text-xs text-[var(--text-secondary)]">
                          Input: {formatBytes(totalInputImageBytes)} • Drag cards to reorder
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <GlassButton
                          size="sm"
                          variant="secondary"
                          icon={<Plus className="w-3.5 h-3.5" />}
                          onClick={() => imgInputRef.current?.click()}
                        >
                          Add More
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          icon={<Trash2 className="w-3.5 h-3.5" />}
                          onClick={clearAllImages}
                        >
                          Clear
                        </GlassButton>
                      </div>
                    </div>

                    <div
                      data-testid="pdf-page-grid"
                      className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[430px] overflow-y-auto pr-1"
                    >
                      {images.map((item, idx) => (
                        <motion.div
                          layout
                          key={item.uid}
                          draggable
                          onDragStart={() => setDraggedIdx(idx)}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverIdx(idx);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (draggedIdx !== null) moveImageItem(draggedIdx, idx);
                            setDraggedIdx(null);
                            setDragOverIdx(null);
                          }}
                          onDragEnd={() => {
                            setDraggedIdx(null);
                            setDragOverIdx(null);
                          }}
                          data-testid={`pdf-page-card-${idx}`}
                          className={`group relative rounded-xl border p-2.5 flex flex-col bg-[var(--solid-card-subtle)] transition select-none cursor-grab active:cursor-grabbing ${
                            dragOverIdx === idx
                              ? 'border-cyan-400 bg-cyan-500/10 scale-[1.02]'
                              : 'border-[var(--solid-card-border)] hover:border-[var(--glass-border-strong)]'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                              <GripVertical className="w-2.5 h-2.5 opacity-70" />P{idx + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeImageAt(idx)}
                              className="p-1 rounded-md text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 transition"
                              title="Remove page"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="relative h-28 w-full rounded-lg solid-surface-subtle overflow-hidden flex items-center justify-center">
                            <img
                              src={item.previewUrl}
                              alt={item.name}
                              style={{ transform: `rotate(${item.rotationDeg}deg)` }}
                              className="max-h-full max-w-full object-contain transition-transform duration-200"
                            />
                            {item.rotationDeg > 0 && (
                              <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded nexus-dark-pill text-[9px] font-semibold">
                                {item.rotationDeg}°
                              </span>
                            )}
                          </div>

                          <p className="text-[11px] font-medium truncate mt-2 text-[var(--text-primary)]">
                            {item.name}
                          </p>
                          <p className="text-[10px] text-[var(--text-muted)]">
                            {formatBytes(item.sizeBytes)}
                            {item.widthPx && item.heightPx
                              ? ` • ${item.widthPx}×${item.heightPx}`
                              : ''}
                          </p>

                          <div className="flex items-center justify-between gap-1 mt-2 pt-1.5 border-t border-[var(--border-subtle)]">
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                data-testid={`pdf-move-left-${idx}`}
                                disabled={idx === 0}
                                onClick={() => moveImageItem(idx, idx - 1)}
                                className="p-1 rounded glass-hover disabled:opacity-30 text-[var(--text-secondary)]"
                                title="Move earlier"
                              >
                                <ArrowLeft className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                data-testid={`pdf-move-right-${idx}`}
                                disabled={idx === images.length - 1}
                                onClick={() => moveImageItem(idx, idx + 1)}
                                className="p-1 rounded glass-hover disabled:opacity-30 text-[var(--text-secondary)]"
                                title="Move later"
                              >
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </div>
                            <button
                              type="button"
                              data-testid={`pdf-rotate-${idx}`}
                              onClick={() => rotateImageAt(idx)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium glass-hover text-cyan-400"
                              title="Rotate 90°"
                            >
                              <RotateCw className="w-3 h-3" />
                              Rotate
                            </button>
                          </div>
                        </motion.div>
                      ))}
                    </div>
                  </GlassCard>
                )}

                {imgResult && (
                  <GlassCard
                    testId="pdf-merged-ready-banner"
                    className="border border-emerald-500/35 bg-emerald-500/5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="h-11 w-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                          <FileCheck2 className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                              {imgResult.filename}
                            </h3>
                            <Badge tone="green">{imgResult.page_count} Pages</Badge>
                            {imgResult.reduction_pct > 0 && (
                              <Badge tone="cyan">
                                {imgResult.reduction_pct.toFixed(1)}% Smaller
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            Input: {formatBytes(imgResult.total_input_bytes)} → PDF:{' '}
                            <span className="font-semibold text-emerald-400">
                              {formatBytes(imgResult.output_pdf_bytes)}
                            </span>
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <GlassButton
                          size="sm"
                          variant="secondary"
                          icon={<Eye className="w-3.5 h-3.5" />}
                          onClick={() =>
                            setPreviewModal({
                              path: imgResult.output_path,
                              name: imgResult.filename,
                            })
                          }
                        >
                          Preview PDF
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant="primary"
                          testId="pdf-download-btn"
                          icon={<Download className="w-3.5 h-3.5" />}
                          onClick={() =>
                            triggerFileDownload(imgResult.output_path, imgResult.filename)
                          }
                        >
                          Download PDF
                        </GlassButton>
                      </div>
                    </div>
                  </GlassCard>
                )}
              </div>

              <div className="lg:col-span-4 space-y-4">
                <GlassCard className="space-y-4">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    PDF Layout & Compression
                  </h3>

                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                      Output Filename
                    </label>
                    <input
                      data-testid="pdf-filename-input"
                      value={imgOutputName}
                      onChange={(e) => setImgOutputName(e.target.value)}
                      placeholder={
                        images.length > 0
                          ? `${images[0].name.replace(/\.[^.]+$/, '')}_merged.pdf`
                          : 'merged_document.pdf'
                      }
                      className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                      Page Size
                    </label>
                    <div className="grid grid-cols-3 gap-2" data-testid="pdf-page-size">
                      {(
                        [
                          { id: 'a4', label: 'A4', sub: '210×297mm' },
                          { id: 'letter', label: 'Letter', sub: '8.5×11 in' },
                          { id: 'fit', label: 'Fit Image', sub: 'Exact' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`pdf-size-${opt.id}`}
                          onClick={() => setPageSize(opt.id)}
                          className={`p-2 rounded-xl border text-center transition ${
                            pageSize === opt.id
                              ? 'border-[var(--accent-pill-border)] bg-[var(--accent-pill-bg)] text-[var(--nexus-accent-ink)]'
                              : 'border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <div className="text-xs font-semibold">{opt.label}</div>
                          <div
                            className={`text-[10px] ${
                              pageSize === opt.id
                                ? 'text-[var(--nexus-accent-ink)]'
                                : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {opt.sub}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {pageSize !== 'fit' && (
                    <>
                      <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                          Orientation
                        </label>
                        <div className="grid grid-cols-3 gap-2" data-testid="pdf-orientation">
                          {(
                            [
                              { id: 'auto', label: 'Auto' },
                              { id: 'portrait', label: 'Portrait' },
                              { id: 'landscape', label: 'Landscape' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`pdf-orient-${opt.id}`}
                              onClick={() => setOrientation(opt.id)}
                              className={`py-2 px-2 rounded-xl border text-xs font-medium transition ${
                                orientation === opt.id
                                  ? 'border-sky-400/60 bg-sky-500/12 text-sky-300'
                                  : 'border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                          Page Margins
                        </label>
                        <div className="grid grid-cols-3 gap-2" data-testid="pdf-margin">
                          {[
                            { pt: 0, label: 'None' },
                            { pt: 18, label: 'Small' },
                            { pt: 36, label: 'Standard' },
                          ].map((m) => (
                            <button
                              key={m.pt}
                              type="button"
                              data-testid={`pdf-margin-${m.pt}`}
                              onClick={() => setMarginPt(m.pt)}
                              className={`py-1.5 px-2 rounded-xl border text-xs font-medium transition ${
                                marginPt === m.pt
                                  ? 'border-sky-400/60 bg-sky-500/12 text-sky-300'
                                  : 'border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}

                  <div className="p-3 rounded-xl solid-surface-subtle space-y-2.5">
                    <label className="flex items-center justify-between cursor-pointer">
                      <div>
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          Optimize & Compress PDF
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Shrink embedded images for fast sharing
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={imgCompress}
                        onChange={(e) => setImgCompress(e.target.checked)}
                        className="accent-cyan-500 h-4 w-4"
                      />
                    </label>
                    {imgCompress && (
                      <div className="grid grid-cols-3 gap-1.5 pt-1">
                        {(
                          [
                            { id: 'high_quality', label: 'High' },
                            { id: 'balanced', label: 'Balanced' },
                            { id: 'smallest_size', label: 'Smallest' },
                          ] as const
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setImgPreset(p.id)}
                            className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition ${
                              imgPreset === p.id
                                ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                                : 'border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <GlassButton
                    className="w-full"
                    size="lg"
                    variant="primary"
                    testId="pdf-merge-submit-btn"
                    loading={imgBuilding}
                    disabled={images.length === 0}
                    icon={<Sparkles className="w-4 h-4" />}
                    onClick={buildPdfFromImages}
                  >
                    {imgBuilding
                      ? imgBuildStep || 'Generating PDF...'
                      : images.length === 0
                        ? 'Add Images to Create PDF'
                        : `Create PDF (${images.length} ${images.length === 1 ? 'Page' : 'Pages'})`}
                  </GlassButton>
                </GlassCard>
              </div>
            </motion.div>
          )}

          {/* =============================================================== */}
          {/* SUB-TOOL 3: MERGE & SPLIT PDFS                                  */}
          {/* =============================================================== */}
          {activeTab === 'merge-split' && (
            <motion.div
              key="tab-merge-split"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-5"
            >
              <div className="lg:col-span-8 space-y-4">
                <input
                  ref={mergeInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  multiple
                  data-testid="pdf-merge-file-input"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      addMergePdfFiles(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setMergeDragActive(true);
                  }}
                  onDragLeave={() => setMergeDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setMergeDragActive(false);
                    if (e.dataTransfer.files?.length) addMergePdfFiles(e.dataTransfer.files);
                  }}
                  onClick={() => mergeInputRef.current?.click()}
                  className={`solid-surface-card rounded-2xl p-6 border-2 border-dashed cursor-pointer transition-all text-center ${
                    mergeDragActive
                      ? 'border-cyan-400 bg-cyan-500/10 scale-[1.005]'
                      : 'border-[var(--solid-card-border)] hover:border-sky-400/50'
                  }`}
                >
                  <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-blue-600/25 to-cyan-500/20 border border-sky-400/30 flex items-center justify-center mx-auto mb-2.5 text-sky-400">
                    <FilePlus2 className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    Drop one or multiple PDFs here to merge, split custom ranges, or visually reorder pages
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    {mergeLoadingText ||
                      'Interactive page thumbnails let you drag-reorder, rotate, or delete individual pages across documents'}
                  </p>
                </div>

                {mergeDocs.length > 0 && (
                  <GlassCard className="space-y-3.5" padding="p-4">
                    {/* Source Documents Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {mergeDocs.map((d) => (
                          <span
                            key={d.docUid}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border ${d.colorClass}`}
                          >
                            <FileText className="w-3 h-3" />
                            <span className="max-w-[160px] truncate">{d.name}</span>
                            <span className="opacity-70">({d.inspect.page_count}p)</span>
                            <button
                              type="button"
                              onClick={() => removeMergeDoc(d.docUid)}
                              className="hover:text-rose-300 ml-0.5"
                              title="Remove document"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <GlassButton
                          size="sm"
                          variant="secondary"
                          icon={<Plus className="w-3.5 h-3.5" />}
                          onClick={() => mergeInputRef.current?.click()}
                        >
                          Add PDF
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          icon={<RotateCcw className="w-3.5 h-3.5" />}
                          onClick={resetMergePagesFromDocs}
                        >
                          Reset Pages
                        </GlassButton>
                      </div>
                    </div>

                    {/* Interactive Page Thumbnails Grid */}
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-[var(--text-secondary)]">
                        Showing <strong className="text-[var(--text-primary)]">{mergePages.length}</strong>{' '}
                        workspace page(s) • Drag thumbnails to reorder across PDFs
                      </span>
                      <button
                        type="button"
                        onClick={() => setMergePages((prev) => [...prev].reverse())}
                        className="text-xs text-sky-400 hover:underline"
                      >
                        Reverse Order
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[450px] overflow-y-auto pr-1">
                      {mergePages.map((pg, idx) => {
                        const pos1Based = idx + 1;
                        const inRange = mergeHighlightedSet.has(pos1Based);
                        return (
                          <motion.div
                            layout
                            key={pg.uid}
                            draggable
                            onDragStart={() => setMergePageDragIdx(idx)}
                            onDragOver={(e) => {
                              e.preventDefault();
                              setMergePageOverIdx(idx);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (mergePageDragIdx !== null) moveMergePage(mergePageDragIdx, idx);
                              setMergePageDragIdx(null);
                              setMergePageOverIdx(null);
                            }}
                            onDragEnd={() => {
                              setMergePageDragIdx(null);
                              setMergePageOverIdx(null);
                            }}
                            data-testid={`merge-page-thumb-${idx}`}
                            className={`rounded-xl border p-2.5 flex flex-col transition select-none cursor-grab active:cursor-grabbing ${
                              mergePageOverIdx === idx
                                ? 'border-cyan-400 bg-cyan-500/15 scale-[1.02]'
                                : inRange
                                  ? 'border-sky-400/45 bg-sky-500/[0.04]'
                                  : 'border-[var(--solid-card-border)] bg-[var(--solid-card-subtle)] opacity-45'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1.5 gap-1">
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                                <GripVertical className="w-2.5 h-2.5" />#{pos1Based}
                              </span>
                              <button
                                type="button"
                                data-testid={`delete-merge-page-${idx}`}
                                onClick={() => deleteMergePage(idx)}
                                className="p-1 rounded text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10"
                                title="Delete page"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>

                            <div
                              onClick={() =>
                                setZoomThumb({
                                  title: `${pg.docName} — Page ${pg.pageNumber}`,
                                  url: pg.thumbnailDataUrl,
                                })
                              }
                              className="relative h-32 w-full rounded-lg bg-white overflow-hidden flex items-center justify-center border border-[var(--solid-card-border)] cursor-zoom-in"
                            >
                              <img
                                src={pg.thumbnailDataUrl}
                                alt={`Page ${pg.pageNumber}`}
                                style={{ transform: `rotate(${pg.extraRotationDeg}deg)` }}
                                className="max-h-full max-w-full object-contain transition-transform duration-200"
                              />
                              {pg.extraRotationDeg > 0 && (
                                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded nexus-dark-pill text-[9px] font-semibold">
                                  +{pg.extraRotationDeg}°
                                </span>
                              )}
                            </div>

                            <div className="mt-2 flex items-center justify-between gap-1">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-medium border truncate max-w-[105px] ${pg.docColorClass}`}
                              >
                                {pg.docName}
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                                p.{pg.pageNumber}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-1 mt-2 pt-1.5 border-t border-[var(--border-subtle)]">
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => moveMergePage(idx, idx - 1)}
                                  className="p-1 rounded glass-hover disabled:opacity-30 text-[var(--text-secondary)]"
                                >
                                  <ArrowLeft className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === mergePages.length - 1}
                                  onClick={() => moveMergePage(idx, idx + 1)}
                                  className="p-1 rounded glass-hover disabled:opacity-30 text-[var(--text-secondary)]"
                                >
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => rotateMergePage(idx)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium glass-hover text-cyan-400"
                              >
                                <RotateCw className="w-3 h-3" />
                                Rotate
                              </button>
                            </div>
                          </motion.div>
                        );
                      })}
                    </div>
                  </GlassCard>
                )}

                {mergeResult && (
                  <GlassCard
                    data-testid="pdf-merge-result-banner"
                    className="border border-emerald-500/35 bg-emerald-500/5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="h-11 w-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                          {mergeResult.is_zip_bundle ? (
                            <FolderArchive className="w-5 h-5" />
                          ) : (
                            <FileCheck2 className="w-5 h-5" />
                          )}
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                              {mergeResult.primary_filename}
                            </h3>
                            <Badge tone="green">
                              {mergeResult.total_pages_exported} Page
                              {mergeResult.total_pages_exported === 1 ? '' : 's'} Exported
                            </Badge>
                          </div>
                          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            Output size: {formatBytes(mergeResult.primary_size_bytes)} •{' '}
                            {mergeResult.parts.length} PDF file(s)
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {!mergeResult.is_zip_bundle && (
                          <GlassButton
                            size="sm"
                            variant="secondary"
                            icon={<Eye className="w-3.5 h-3.5" />}
                            onClick={() =>
                              setPreviewModal({
                                path: mergeResult.primary_output_path,
                                name: mergeResult.primary_filename,
                              })
                            }
                          >
                            Preview PDF
                          </GlassButton>
                        )}
                        <GlassButton
                          size="sm"
                          data-testid="pdf-merge-download-btn"
                          icon={<Download className="w-3.5 h-3.5" />}
                          onClick={() =>
                            triggerFileDownload(
                              mergeResult.primary_output_path,
                              mergeResult.primary_filename
                            )
                          }
                        >
                          {mergeResult.is_zip_bundle ? 'Download All (.ZIP)' : 'Download PDF'}
                        </GlassButton>
                      </div>
                    </div>

                    {mergeResult.parts.length > 1 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[var(--border-subtle)]">
                        {mergeResult.parts.map((part) => (
                          <div
                            key={part.output_path}
                            className="flex items-center justify-between p-2.5 rounded-xl solid-surface-subtle text-xs"
                          >
                            <div className="min-w-0 pr-2">
                              <p className="font-medium truncate text-[var(--text-primary)]">
                                {part.filename}
                              </p>
                              <p className="text-[10px] text-[var(--text-muted)]">
                                Range {part.label} • {part.page_count}p •{' '}
                                {formatBytes(part.size_bytes)}
                              </p>
                            </div>
                            <GlassButton
                              size="sm"
                              variant="secondary"
                              icon={<Download className="w-3 h-3" />}
                              onClick={() =>
                                triggerFileDownload(part.output_path, part.filename)
                              }
                            >
                              Save
                            </GlassButton>
                          </div>
                        ))}
                      </div>
                    )}
                  </GlassCard>
                )}
              </div>

              <div className="lg:col-span-4">
                <GlassCard className="space-y-4">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Merge & Custom Split Controls
                  </h3>

                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                      Export Mode
                    </label>
                    <div className="space-y-2">
                      {(
                        [
                          {
                            id: 'single_pdf',
                            label: 'Combine into Single PDF',
                            sub: 'Merges selected/reordered pages into one PDF',
                          },
                          {
                            id: 'split_ranges',
                            label: 'Split Ranges into Separate PDFs',
                            sub: 'Each comma range (e.g. 1-2, 3-5) becomes its own PDF',
                          },
                          {
                            id: 'split_every_page',
                            label: 'Split Every Page (.ZIP)',
                            sub: 'Extracts each page into an individual PDF file',
                          },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          data-testid={`merge-mode-${m.id}`}
                          onClick={() => setMergeExportMode(m.id)}
                          className={`w-full text-left p-3 rounded-xl border transition ${
                            mergeExportMode === m.id
                              ? 'border-sky-400/60 bg-sky-500/12'
                              : 'border-[var(--solid-card-border)] hover:border-[var(--glass-border-strong)]'
                          }`}
                        >
                          <div className="text-xs font-semibold text-[var(--text-primary)]">
                            {m.label}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                            {m.sub}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {mergeExportMode !== 'split_every_page' && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-medium text-[var(--text-secondary)]">
                          Custom Page Ranges (Optional)
                        </label>
                        {mergePages.length > 0 && !mergeRangeValidation.error && (
                          <span className="text-[11px] text-cyan-400 font-medium">
                            {mergeRangeValidation.pages.length} page(s) matched
                          </span>
                        )}
                      </div>
                      <input
                        data-testid="pdf-merge-range-input"
                        value={mergeRangeSpec}
                        onChange={(e) => setMergeRangeSpec(e.target.value)}
                        placeholder="e.g. 1-3, 8, 10-12 (blank = all pages)"
                        className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                      {mergeRangeValidation.error && mergePages.length > 0 && (
                        <p className="text-[11px] text-rose-400 mt-1">
                          {mergeRangeValidation.error}
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                      Output Filename
                    </label>
                    <input
                      value={mergeOutputName}
                      onChange={(e) => setMergeOutputName(e.target.value)}
                      placeholder={
                        mergeExportMode === 'single_pdf'
                          ? 'merged_document.pdf'
                          : 'split_pages_bundle.zip'
                      }
                      className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                    />
                  </div>

                  <GlassButton
                    className="w-full"
                    size="lg"
                    variant="primary"
                    data-testid="run-merge-split-btn"
                    loading={mergeBusy}
                    disabled={mergePages.length === 0 || Boolean(mergeRangeValidation.error)}
                    icon={<Layers className="w-4 h-4" />}
                    onClick={runMergeOrSplit}
                  >
                    {mergeExportMode === 'single_pdf'
                      ? `Export Merged PDF (${mergeRangeValidation.pages.length || mergePages.length}p)`
                      : 'Split & Export PDFs'}
                  </GlassButton>
                </GlassCard>
              </div>
            </motion.div>
          )}

          {/* =============================================================== */}
          {/* SUB-TOOL 4: PDF TO IMAGES (High-DPI PNG / JPG / WebP + ZIP)     */}
          {/* =============================================================== */}
          {activeTab === 'pdf-to-images' && (
            <motion.div
              key="tab-pdf-to-images"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-5"
            >
              <div className="lg:col-span-8 space-y-4">
                <input
                  ref={p2iInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  data-testid="pdf-to-images-file-input"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      handleSelectP2iPdf(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setP2iDragActive(true);
                  }}
                  onDragLeave={() => setP2iDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setP2iDragActive(false);
                    if (e.dataTransfer.files?.length) handleSelectP2iPdf(e.dataTransfer.files);
                  }}
                  onClick={() => p2iInputRef.current?.click()}
                  className={`solid-surface-card rounded-2xl p-6 border-2 border-dashed cursor-pointer transition-all text-center ${
                    p2iDragActive
                      ? 'border-cyan-400 bg-cyan-500/10 scale-[1.005]'
                      : 'border-[var(--solid-card-border)] hover:border-sky-400/50'
                  }`}
                >
                  <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-blue-600/25 to-cyan-500/20 border border-sky-400/30 flex items-center justify-center mx-auto mb-2.5 text-sky-400">
                    <Images className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    {p2iFile
                      ? `Loaded: ${p2iFile.name} (${formatBytes(p2iFile.size)})`
                      : 'Drop a PDF here to render crisp High-DPI PNG, JPG, or WebP images'}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    {p2iLoadingThumbs
                      ? 'Rendering interactive page previews...'
                      : 'Select individual pages or export the entire document as a ZIP bundle'}
                  </p>
                </div>

                {p2iExporting && (
                  <GlassCard padding="p-4" className="space-y-2 border border-sky-500/35">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-sky-300">{p2iProgressLabel}</span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {p2iProgressPct}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full glass-track overflow-hidden">
                      <motion.div
                        animate={{ width: `${p2iProgressPct}%` }}
                        transition={{ duration: 0.25 }}
                        className="h-full rounded-full bg-gradient-to-r from-blue-500 to-cyan-400"
                      />
                    </div>
                  </GlassCard>
                )}

                {p2iResult && (
                  <GlassCard
                    data-testid="pdf-to-images-result"
                    className="border border-emerald-500/35 bg-emerald-500/5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="h-11 w-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                          <ImageIcon className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                              {p2iResult.image_count} {p2iResult.format.toUpperCase()} Image(s) Ready
                            </h3>
                            <Badge tone="green">{p2iResult.dpi} DPI</Badge>
                          </div>
                          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            ZIP archive: {p2iResult.zip_filename} ({formatBytes(p2iResult.zip_size_bytes)})
                          </p>
                        </div>
                      </div>
                      <GlassButton
                        size="sm"
                        data-testid="p2i-download-zip-btn"
                        icon={<Download className="w-3.5 h-3.5" />}
                        onClick={() =>
                          triggerFileDownload(p2iResult.zip_output_path, p2iResult.zip_filename)
                        }
                      >
                        Download All (.ZIP)
                      </GlassButton>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[var(--border-subtle)] max-h-56 overflow-y-auto">
                      {p2iResult.items.map((img) => (
                        <div
                          key={img.output_path}
                          className="flex items-center justify-between p-2.5 rounded-xl solid-surface-subtle text-xs"
                        >
                          <div className="min-w-0 pr-2">
                            <p className="font-medium truncate text-[var(--text-primary)]">
                              {img.filename}
                            </p>
                            <p className="text-[10px] text-[var(--text-muted)]">
                              {img.width_px}×{img.height_px}px • {formatBytes(img.size_bytes)}
                            </p>
                          </div>
                          <GlassButton
                            size="sm"
                            variant="secondary"
                            icon={<Download className="w-3 h-3" />}
                            onClick={() => triggerFileDownload(img.output_path, img.filename)}
                          >
                            Save
                          </GlassButton>
                        </div>
                      ))}
                    </div>
                  </GlassCard>
                )}

                {p2iThumbs.length > 0 && (
                  <GlassCard className="space-y-3" padding="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Selected {p2iSelected.size} of {p2iThumbs.length} page(s)
                      </span>
                      <div className="flex items-center gap-2">
                        <GlassButton
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setP2iSelected(new Set(p2iThumbs.map((p) => p.pageNumber)))
                          }
                        >
                          Select All
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          variant="ghost"
                          onClick={() => setP2iSelected(new Set())}
                        >
                          Deselect All
                        </GlassButton>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-[420px] overflow-y-auto pr-1">
                      {p2iThumbs.map((t) => {
                        const checked = p2iSelected.has(t.pageNumber);
                        return (
                          <div
                            key={t.pageNumber}
                            onClick={() => toggleP2iPage(t.pageNumber)}
                            data-testid={`p2i-page-card-${t.pageNumber}`}
                            className={`rounded-xl border p-2.5 cursor-pointer transition select-none ${
                              checked
                                ? 'border-sky-400/60 bg-sky-500/10'
                                : 'border-[var(--solid-card-border)] bg-[var(--solid-card-subtle)] opacity-55 hover:opacity-85'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                                Page {t.pageNumber}
                              </span>
                              {checked ? (
                                <CheckSquare className="w-4 h-4 text-sky-400" />
                              ) : (
                                <Square className="w-4 h-4 text-[var(--text-muted)]" />
                              )}
                            </div>
                            <div className="h-32 rounded-lg bg-white overflow-hidden flex items-center justify-center border border-[var(--solid-card-border)]">
                              <img
                                src={t.thumbnailDataUrl}
                                alt={`Page ${t.pageNumber}`}
                                className="max-h-full max-w-full object-contain"
                              />
                            </div>
                            <p className="text-[10px] text-[var(--text-muted)] mt-1.5 text-center">
                              {Math.round((t.widthPt * p2iDpi) / 72)}×
                              {Math.round((t.heightPt * p2iDpi) / 72)} px @ {p2iDpi} DPI
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </GlassCard>
                )}
              </div>

              <div className="lg:col-span-4">
                <GlassCard className="space-y-4">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Image Format & Resolution
                  </h3>

                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                      Image Format
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'png', label: 'PNG', sub: 'Lossless' },
                          { id: 'jpg', label: 'JPG', sub: 'Compact' },
                          { id: 'webp', label: 'WebP', sub: 'Modern' },
                        ] as const
                      ).map((fmt) => (
                        <button
                          key={fmt.id}
                          type="button"
                          data-testid={`p2i-format-${fmt.id}`}
                          onClick={() => setP2iFormat(fmt.id)}
                          className={`p-2.5 rounded-xl border text-center transition ${
                            p2iFormat === fmt.id
                              ? 'border-sky-400/60 bg-sky-500/12 text-sky-300'
                              : 'border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <div className="text-xs font-semibold">{fmt.label}</div>
                          <div className="text-[10px] opacity-75">{fmt.sub}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                      Render Density (DPI)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { dpi: 150, label: '150 DPI', sub: 'Standard HD' },
                        { dpi: 300, label: '300 DPI', sub: 'Print Crisp' },
                        { dpi: 72, label: '72 DPI', sub: 'Fast Web' },
                        { dpi: 400, label: '400 DPI', sub: 'Ultra Detail' },
                      ].map((d) => (
                        <button
                          key={d.dpi}
                          type="button"
                          onClick={() => setP2iDpi(d.dpi)}
                          className={`p-2 rounded-xl border text-left transition ${
                            p2iDpi === d.dpi
                              ? 'border-sky-400/60 bg-sky-500/12 text-sky-300'
                              : 'border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <div className="text-xs font-semibold">{d.label}</div>
                          <div className="text-[10px] opacity-75">{d.sub}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {p2iFormat !== 'png' && (
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-[var(--text-secondary)]">Encoder Quality</span>
                        <span className="font-semibold text-sky-400">{p2iQuality}%</span>
                      </div>
                      <NexusSlider
                        variant="crystal"
                        min={60}
                        max={100}
                        step={1}
                        value={p2iQuality}
                        onChange={setP2iQuality}
                        ariaLabel="Encoder quality"
                        formatValue={(v) => `${v}%`}
                        testId="pdf-encoder-quality"
                        className="w-full"
                      />
                    </div>
                  )}

                  {p2iThumbs.length > 0 && (
                    <div>
                      <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                        Quick Page Range Filter
                      </label>
                      <input
                        value={p2iRangeInput}
                        onChange={(e) => applyP2iRangeString(e.target.value)}
                        placeholder="e.g. 1-3, 5 (blank = all)"
                        className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                      />
                    </div>
                  )}

                  <GlassButton
                    className="w-full"
                    size="lg"
                    variant="primary"
                    data-testid="run-pdf-to-images-btn"
                    loading={p2iExporting}
                    disabled={!p2iFile || p2iSelected.size === 0}
                    icon={<Images className="w-4 h-4" />}
                    onClick={runExportPdfToImages}
                  >
                    {p2iSelected.size > 0
                      ? `Export ${p2iSelected.size} Page(s) to ${p2iFormat.toUpperCase()}`
                      : 'Select Pages to Export'}
                  </GlassButton>
                </GlassCard>
              </div>
            </motion.div>
          )}

          {/* =============================================================== */}
          {/* SUB-TOOL 5: WATERMARK & METADATA CLEANER                        */}
          {/* =============================================================== */}
          {activeTab === 'watermark-clean' && (
            <motion.div
              key="tab-watermark-clean"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-5"
            >
              <div className="lg:col-span-7 space-y-4">
                <input
                  ref={wmInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  data-testid="pdf-watermark-file-input"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      handleSelectWatermarkPdf(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />
                <input
                  ref={wmLogoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      handleSelectWatermarkLogo(e.target.files);
                      e.target.value = '';
                    }
                  }}
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setWmDragActive(true);
                  }}
                  onDragLeave={() => setWmDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setWmDragActive(false);
                    if (e.dataTransfer.files?.length) handleSelectWatermarkPdf(e.dataTransfer.files);
                  }}
                  onClick={() => wmInputRef.current?.click()}
                  className={`solid-surface-card rounded-2xl p-6 border-2 border-dashed cursor-pointer transition-all text-center ${
                    wmDragActive
                      ? 'border-cyan-400 bg-cyan-500/10 scale-[1.005]'
                      : 'border-[var(--solid-card-border)] hover:border-sky-400/50'
                  }`}
                >
                  <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-blue-600/25 to-indigo-500/20 border border-sky-400/30 flex items-center justify-center mx-auto mb-2.5 text-sky-400">
                    <Stamp className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    {wmFile
                      ? `Loaded: ${wmFile.name} (${formatBytes(wmFile.size)})`
                      : 'Drop a PDF here to stamp diagonal text/logo watermarks & scrub hidden metadata'}
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    {wmLoadingDoc
                      ? 'Inspecting PDF Info dictionary & XMP metadata...'
                      : 'Strips Author, Creator, Producer, Title, Subject, Keywords, CreationDate & XMP streams'}
                  </p>
                </div>

                {/* Live Interactive Watermark Preview + Metadata Inspector */}
                {wmInspect && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Live Page 1 Watermark Preview */}
                    <GlassCard className="space-y-3" padding="p-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Live Page Preview
                        </span>
                        <Badge tone="blue">{wmInspect.page_count} Pages</Badge>
                      </div>

                      <div className="relative h-72 rounded-xl solid-surface-subtle flex items-center justify-center overflow-hidden p-3">
                        <div className="relative h-full aspect-[1/1.38] bg-white rounded-md shadow-xl overflow-hidden flex items-center justify-center">
                          {wmPage1Thumb && (
                            <img
                              src={wmPage1Thumb.thumbnailDataUrl}
                              alt="Page 1 Preview"
                              className="w-full h-full object-contain"
                            />
                          )}

                          {/* Live Watermark Overlay */}
                          {wmMode === 'text' && wmText.trim() && (
                            <div
                              className={`absolute inset-0 pointer-events-none flex ${
                                wmPosition === 'header'
                                  ? 'items-start justify-center pt-4'
                                  : wmPosition === 'footer'
                                    ? 'items-end justify-center pb-4'
                                    : 'items-center justify-center'
                              }`}
                            >
                              {wmPosition === 'tile' ? (
                                <div className="grid grid-cols-2 gap-6 p-2">
                                  {[0, 1, 2, 3, 4, 5].map((n) => (
                                    <span
                                      key={n}
                                      style={{
                                        opacity: wmOpacity / 100,
                                        color: wmColorHex,
                                        transform: `rotate(${-wmRotationDeg}deg) scale(${
                                          (wmScalePct / 100) * 0.65
                                        })`,
                                      }}
                                      className="font-bold tracking-wider text-xs whitespace-nowrap select-none"
                                    >
                                      {wmText}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span
                                  style={{
                                    opacity: wmOpacity / 100,
                                    color: wmColorHex,
                                    transform: `rotate(${
                                      wmPosition === 'center' ? -wmRotationDeg : 0
                                    }deg) scale(${wmScalePct / 100})`,
                                  }}
                                  className="font-extrabold tracking-widest text-lg whitespace-nowrap select-none"
                                >
                                  {wmText}
                                </span>
                              )}
                            </div>
                          )}

                          {wmMode === 'image' && wmLogoPreview && (
                            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                              <img
                                src={wmLogoPreview}
                                alt="Logo Watermark"
                                style={{
                                  opacity: wmOpacity / 100,
                                  width: `${Math.min(85, Math.max(15, wmScalePct * 0.42))}%`,
                                }}
                                className="object-contain select-none"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </GlassCard>

                    {/* Detected Hidden Metadata Inspector */}
                    <GlassCard className="space-y-3" padding="p-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Hidden Metadata Inspector
                        </span>
                        <Badge
                          tone={wmInspect.metadata.total_populated_fields > 0 ? 'amber' : 'green'}
                        >
                          {wmInspect.metadata.total_populated_fields > 0
                            ? `${wmInspect.metadata.total_populated_fields} Fields Found`
                            : '0 Hidden Fields'}
                        </Badge>
                      </div>

                      <div className="space-y-1.5 text-xs max-h-64 overflow-y-auto pr-1">
                        {[
                          { label: 'Title', val: wmInspect.metadata.title },
                          { label: 'Author', val: wmInspect.metadata.author },
                          { label: 'Subject', val: wmInspect.metadata.subject },
                          { label: 'Keywords', val: wmInspect.metadata.keywords },
                          { label: 'Creator App', val: wmInspect.metadata.creator },
                          { label: 'PDF Producer', val: wmInspect.metadata.producer },
                          { label: 'Creation Date', val: wmInspect.metadata.creation_date },
                          { label: 'Modified Date', val: wmInspect.metadata.mod_date },
                          {
                            label: 'XMP Stream',
                            val: wmInspect.metadata.has_xmp_metadata ? 'Embedded XMP XML' : null,
                          },
                        ].map((row) => (
                          <div
                            key={row.label}
                            className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg solid-surface-subtle"
                          >
                            <span className="text-[var(--text-muted)] shrink-0">{row.label}</span>
                            <span
                              className={`truncate font-mono text-[11px] ${
                                row.val ? 'text-amber-300' : 'text-slate-500'
                              }`}
                            >
                              {row.val || '—'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </GlassCard>
                  </div>
                )}

                {wmResult && (
                  <GlassCard
                    data-testid="pdf-watermark-result-banner"
                    className="border border-emerald-500/35 bg-emerald-500/5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="h-11 w-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                          <ShieldCheck className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                              {wmResult.filename}
                            </h3>
                            <Badge tone="green">
                              {wmResult.scrubbed_fields_count} Metadata Field(s) Scrubbed
                            </Badge>
                            {wmResult.watermarked_pages > 0 && (
                              <Badge tone="cyan">{wmResult.watermarked_pages} Pages Stamped</Badge>
                            )}
                          </div>
                          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            Remaining metadata fields:{' '}
                            <strong className="text-emerald-400">
                              {wmResult.metadata_after.total_populated_fields}
                            </strong>{' '}
                            • Output size: {formatBytes(wmResult.output_bytes)}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <GlassButton
                          size="sm"
                          variant="secondary"
                          icon={<Eye className="w-3.5 h-3.5" />}
                          onClick={() =>
                            setPreviewModal({
                              path: wmResult.output_path,
                              name: wmResult.filename,
                            })
                          }
                        >
                          Preview PDF
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          data-testid="pdf-watermark-download-btn"
                          icon={<Download className="w-3.5 h-3.5" />}
                          onClick={() =>
                            triggerFileDownload(wmResult.output_path, wmResult.filename)
                          }
                        >
                          Download Clean PDF
                        </GlassButton>
                      </div>
                    </div>
                  </GlassCard>
                )}
              </div>

              <div className="lg:col-span-5">
                <GlassCard className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      Watermark & Privacy Scrubber
                    </h3>
                    <SegmentedGlassBar<'text' | 'image' | 'none'>
                      layoutId="wm-mode-pill"
                      size="sm"
                      value={wmMode}
                      onChange={setWmMode}
                      options={[
                        { id: 'text', label: 'Text', icon: <Type className="w-3 h-3" /> },
                        { id: 'image', label: 'Logo', icon: <ImageIcon className="w-3 h-3" /> },
                        { id: 'none', label: 'Clean Only' },
                      ]}
                    />
                  </div>

                  {wmMode === 'text' && (
                    <div className="space-y-2.5">
                      <div>
                        <label className="text-xs font-medium text-[var(--text-secondary)] block mb-1.5">
                          Stamp Text
                        </label>
                        <input
                          data-testid="watermark-text-input"
                          value={wmText}
                          onChange={(e) => setWmText(e.target.value)}
                          placeholder="CONFIDENTIAL"
                          className="glass-input w-full px-3 py-2 rounded-xl text-xs font-semibold tracking-wider"
                        />
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {WATERMARK_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setWmText(preset)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition ${
                              wmText === preset
                                ? 'border-sky-400/60 bg-sky-500/15 text-sky-300'
                                : 'border-[var(--solid-card-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] glass-hover'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {wmMode === 'image' && (
                    <div className="p-3 rounded-xl solid-surface-subtle flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                          {wmLogoFile ? wmLogoFile.name : 'No logo image selected'}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          PNG with transparent background recommended
                        </p>
                      </div>
                      <GlassButton
                        size="sm"
                        variant="secondary"
                        onClick={() => wmLogoInputRef.current?.click()}
                      >
                        Choose Logo
                      </GlassButton>
                    </div>
                  )}

                  {wmMode !== 'none' && (
                    <div className="space-y-3 pt-1">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <div className="flex justify-between text-[11px] mb-1">
                            <span className="text-[var(--text-secondary)]">Opacity</span>
                            <span className="text-sky-400 font-semibold">{wmOpacity}%</span>
                          </div>
                          <NexusSlider
                            variant="mechanical"
                            size="sm"
                            min={5}
                            max={100}
                            step={1}
                            value={wmOpacity}
                            onChange={setWmOpacity}
                            ariaLabel="Watermark opacity"
                            formatValue={(v) => `${v}%`}
                            testId="pdf-wm-opacity"
                            className="w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-[11px] mb-1">
                            <span className="text-[var(--text-secondary)]">Angle</span>
                            <span className="text-sky-400 font-semibold">{wmRotationDeg}°</span>
                          </div>
                          <NexusSlider
                            variant="mechanical"
                            size="sm"
                            min={-90}
                            max={90}
                            step={1}
                            value={wmRotationDeg}
                            onChange={setWmRotationDeg}
                            ariaLabel="Watermark angle"
                            formatValue={(v) => `${v}°`}
                            centerMark
                            testId="pdf-wm-angle"
                            className="w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between text-[11px] mb-1">
                            <span className="text-[var(--text-secondary)]">Scale</span>
                            <span className="text-sky-400 font-semibold">{wmScalePct}%</span>
                          </div>
                          <NexusSlider
                            variant="mechanical"
                            size="sm"
                            min={25}
                            max={200}
                            step={5}
                            value={wmScalePct}
                            onChange={setWmScalePct}
                            ariaLabel="Watermark scale"
                            formatValue={(v) => `${v}%`}
                            testId="pdf-wm-scale"
                            className="w-full"
                          />
                        </div>
                      </div>

                      {wmMode === 'text' && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-[var(--text-secondary)]">Stamp Color</span>
                          <div className="flex items-center gap-1.5">
                            {WATERMARK_COLORS.map((c) => (
                              <button
                                key={c.hex}
                                type="button"
                                onClick={() => setWmColorHex(c.hex)}
                                title={c.label}
                                style={{ backgroundColor: c.hex }}
                                className={`w-5 h-5 rounded-full border transition ${
                                  wmColorHex.toUpperCase() === c.hex
                                    ? 'ring-2 ring-sky-400 scale-110 border-white'
                                    : 'border-[var(--glass-border-strong)] opacity-80'
                                }`}
                              />
                            ))}
                            <input
                              type="color"
                              value={wmColorHex}
                              onChange={(e) => setWmColorHex(e.target.value)}
                              className="w-6 h-6 rounded bg-transparent border-0 cursor-pointer"
                            />
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-4 gap-1.5">
                        {(
                          [
                            { id: 'center', label: 'Diagonal' },
                            { id: 'tile', label: 'Tiled Grid' },
                            { id: 'header', label: 'Header' },
                            { id: 'footer', label: 'Footer' },
                          ] as const
                        ).map((pos) => (
                          <button
                            key={pos.id}
                            type="button"
                            onClick={() => setWmPosition(pos.id)}
                            className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition ${
                              wmPosition === pos.id
                                ? 'border-sky-400/60 bg-sky-500/12 text-sky-300'
                                : 'border-[var(--solid-card-border)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {pos.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] space-y-2.5">
                    <label className="flex items-center justify-between cursor-pointer">
                      <div>
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          Strip Hidden PDF Metadata & XMP
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Wipes Author, Creator, Producer, timestamps & XMP tracking XML
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        data-testid="strip-metadata-checkbox"
                        checked={wmStripMetadata}
                        onChange={(e) => setWmStripMetadata(e.target.checked)}
                        className="accent-emerald-500 h-4 w-4"
                      />
                    </label>

                    {wmStripMetadata && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <input
                          type="text"
                          value={wmCleanTitle}
                          onChange={(e) => setWmCleanTitle(e.target.value)}
                          placeholder="Optional clean Title..."
                          className="liquid-input px-2.5 py-1.5 rounded-lg text-xs"
                        />
                        <input
                          type="text"
                          value={wmCleanAuthor}
                          onChange={(e) => setWmCleanAuthor(e.target.value)}
                          placeholder="Optional clean Author..."
                          className="liquid-input px-2.5 py-1.5 rounded-lg text-xs"
                        />
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                        Page Range (optional)
                      </label>
                      <input
                        type="text"
                        value={wmPageRange}
                        onChange={(e) => setWmPageRange(e.target.value)}
                        placeholder="All pages (e.g. 1-3, 5)"
                        className="liquid-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                        Output Filename (optional)
                      </label>
                      <input
                        type="text"
                        value={wmOutputName}
                        onChange={(e) => setWmOutputName(e.target.value)}
                        placeholder="document_clean.pdf"
                        className="liquid-input w-full px-2.5 py-1.5 rounded-lg text-xs"
                      />
                    </div>
                  </div>

                  <GlassButton
                    className="w-full"
                    size="lg"
                    variant="primary"
                    data-testid="apply-watermark-clean-btn"
                    loading={wmBusy}
                    disabled={!wmFile || !wmStagedPath}
                    icon={<ShieldCheck className="w-4 h-4" />}
                    onClick={runWatermarkAndClean}
                  >
                    {wmMode === 'none'
                      ? 'Scrub Metadata & Save Clean PDF'
                      : 'Apply Watermark & Clean Metadata'}
                  </GlassButton>
                </GlassCard>
              </div>
            </motion.div>
          )}
        </AnimatedTabViewport>

        {/* Recent PDF Studio Activity */}
        {studioHistory.length > 0 && (
          <GlassCard className="space-y-3" padding="p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-sky-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Recent PDF Studio Outputs ({studioHistory.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await nexusRpc('pdf_studio_clear_history').catch(() => {});
                  loadHistory();
                }}
                className="text-xs text-[var(--text-muted)] hover:text-rose-400 transition"
              >
                Clear Studio Log
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {studioHistory.slice(0, 6).map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between p-2.5 rounded-xl solid-surface-subtle text-xs"
                >
                  <div className="min-w-0 pr-3">
                    <p className="font-medium truncate text-[var(--text-primary)]">{h.filename}</p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      {h.summary} • {formatBytes(h.output_bytes)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {h.filename.toLowerCase().endsWith('.pdf') && (
                      <GlassButton
                        size="sm"
                        variant="ghost"
                        icon={<Eye className="w-3.5 h-3.5" />}
                        onClick={() =>
                          setPreviewModal({ path: h.output_path, name: h.filename })
                        }
                      />
                    )}
                    <GlassButton
                      size="sm"
                      variant="secondary"
                      icon={<Download className="w-3.5 h-3.5" />}
                      onClick={() => triggerFileDownload(h.output_path, h.filename)}
                    >
                      Save
                    </GlassButton>
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>
        )}

        {/* In-App PDF Document Preview Modal */}
        <AnimatePresence>
          {previewModal && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 nexus-modal-backdrop flex items-center justify-center p-4"
              onClick={() => setPreviewModal(null)}
            >
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="nexus-floating-surface w-full max-w-4xl h-[82vh] rounded-2xl overflow-hidden flex flex-col border border-[var(--mat-floating-border)]"
              >
                <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)]">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCheck2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-sm font-semibold truncate">{previewModal.name}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <GlassButton
                      size="sm"
                      icon={<Download className="w-3.5 h-3.5" />}
                      onClick={() => triggerFileDownload(previewModal.path, previewModal.name)}
                    >
                      Download
                    </GlassButton>
                    <button
                      type="button"
                      onClick={() => setPreviewModal(null)}
                      className="p-1.5 rounded-lg glass-hover text-[var(--text-secondary)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <iframe
                  title="PDF Preview"
                  src={getFileUrl(previewModal.path, true)}
                  className="flex-1 w-full bg-slate-900"
                />
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Page Thumbnail Zoom Lightbox */}
        <AnimatePresence>
          {zoomThumb && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setZoomThumb(null)}
              className="fixed inset-0 z-50 nexus-modal-backdrop flex items-center justify-center p-6"
            >
              <motion.div
                initial={{ scale: 0.92 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.92 }}
                onClick={(e) => e.stopPropagation()}
                className="liquid-glass rounded-2xl p-4 max-w-lg w-full space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {zoomThumb.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoomThumb(null)}
                    className="p-1 rounded-lg glass-hover text-[var(--text-secondary)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="bg-white rounded-xl p-2 flex items-center justify-center max-h-[70vh] overflow-hidden">
                  <img
                    src={zoomThumb.url}
                    alt={zoomThumb.title}
                    className="max-h-[66vh] object-contain"
                  />
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
