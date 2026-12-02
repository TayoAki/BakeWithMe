import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, CaseUpper, ChevronDown, Circle, Cloud,
  CloudOff, Copy, Crop, Download, Ellipsis, Eye, EyeOff, FlipHorizontal2, FlipVertical2, House, Image, ImagePlus, Italic,
  Layers, LayoutGrid, LayoutTemplate, Lock, Maximize, Minus, Play, Plus, Redo2, RotateCw, Shapes, Square,
  Group, Sparkles, Star, StickyNote, Strikethrough, Trash2, Triangle, Type, Underline, Undo2, Ungroup, Unlock, Upload, X, ZoomIn,
} from 'lucide-react';
import { alignToPage, art, copyPage, cropFrame, fonts, makePhotoFade, moveById, moveToBoundary, paint, panCrop, prepareFonts, preparePage, reelFormat,
  distributeOffsets, resizeFromCorner, snapMove, templates, textHeight, uid, visualBounds, visualInsets } from './design.js';
import { exportSelection } from './export.js';
import { Modal, Preview } from './ui.jsx';
import { centeredCrop, CropPanel } from './crop.jsx';
import { captionOf, replaceStyledText, styleCharacters, textFontFamily, textSegments } from './text.js';
import { EffectsPanel } from './effects.jsx';
import { ChatPanel } from './chat.jsx';
import { circledLayers } from './design-chat.js';
import { fitLayerText, layoutIssues, selectionUnits, tidySelection } from './post-draft.js';
import { convertDimension } from './dimensions.js';
import { hasShortBleed, printLayout } from './print-layout.js';
import { maxSlideDuration, minSlideDuration, reelFps, slideDuration, slideshowTimeline } from './slideshow.js';
import { ReelPreview } from './reel-preview.jsx';
import { ReelPhotoImport } from './reel-photo-import.jsx';

const tools = [
  { key: 'chat', label: 'Design chat', Icon: Sparkles },
  { key: 'templates', label: 'Templates', Icon: LayoutTemplate },
  { key: 'elements', label: 'Elements', Icon: Shapes },
  { key: 'text', label: 'Text', Icon: Type },
  { key: 'uploads', label: 'Uploads', Icon: ImagePlus },
  { key: 'photos', label: 'Photos', Icon: Image },
  { key: 'layers', label: 'Layers', Icon: Layers },
].filter((tool) => !(globalThis.FORME_EMBED && ['chat', 'templates'].includes(tool.key)));

const shapes = [
  { kind: 'Rectangle', color: '#6748ed', Icon: Square },
  { kind: 'Circle', color: '#f48ca2', Icon: Circle },
  { kind: 'Triangle', color: '#61b9a8', Icon: Triangle },
  { kind: 'Starburst', color: '#ffae61', Icon: Star },
];

const stock = [
  { name: 'Desert arch', file: 'desert' }, { name: 'Studio interior', file: 'interior' },
  { name: 'Fresh citrus', file: 'citrus' }, { name: 'Beach cliffs', file: 'coast' },
];
const zoomOptions = [25, 50, 75, 100, 125, 150];
const resizeHandles = [
  ['top-left', -1, -1], ['top', 0, -1], ['top-right', 1, -1], ['right', 1, 0],
  ['bottom-right', 1, 1], ['bottom', 0, 1], ['bottom-left', -1, 1], ['left', -1, 0],
];

function ToolButton({ label, onClick, children, disabled, pressed, description }) {
  return <button className="icon-button" title={description || label} aria-label={label} aria-description={description}
    aria-pressed={pressed} disabled={disabled} onClick={onClick}>{children}</button>;
}

function useCanvas(design, page) {
  const ref = useRef(null);
  useEffect(() => {
    let active = true;
    preparePage(page).then((images) => {
      if (active && ref.current) paint(ref.current, design, page, images, Math.min(1, 1600 / Math.max(design.width, design.height)));
    });
    return () => { active = false; };
  }, [design.width, design.height, page]);
  return ref;
}

function rangeIn(editor) {
  const selection = window.getSelection();
  if (!selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) return null;
  const before = range.cloneRange();
  before.selectNodeContents(editor);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return [start, start + range.toString().length];
}

function TextControl({ item, scale, draft, controls, finish, reflectStyle }) {
  const editor = useRef(null);
  const selection = useRef(null);
  function readSelection() {
    const range = rangeIn(editor.current);
    if (!range || !draft.current) return;
    selection.current = range;
    const run = range[0] === range[1] ? null : draft.current.runs?.find(({ start, end }) => start <= range[0] && end > range[0]);
    const displayed = { ...draft.current, ...run?.style };
    reflectStyle((previous) => previous && Object.keys(displayed).some((key) => displayed[key] !== previous[key]) ? displayed : previous);
  }
  function render() {
    const nodes = textSegments(draft.current).map(({ text, style }) => {
      const span = document.createElement('span');
      span.textContent = text;
      if (style.font) span.style.fontFamily = textFontFamily(style.font);
      if (style.size) span.style.fontSize = `${style.size * scale}px`;
      if (style.weight) span.style.fontWeight = style.weight;
      if (style.color) span.style.color = style.color;
      if (style.italic !== undefined) span.style.fontStyle = style.italic ? 'italic' : 'normal';
      if (style.uppercase !== undefined) span.style.textTransform = style.uppercase ? 'uppercase' : 'none';
      if (style.underline !== undefined || style.strikethrough !== undefined) {
        span.style.textDecoration = [style.underline && 'underline', style.strikethrough && 'line-through'].filter(Boolean).join(' ') || 'none';
      }
      return span;
    });
    editor.current.replaceChildren(...nodes);
    const [start, end] = selection.current ?? [0, draft.current.text.length];
    const range = document.createRange();
    function resolve(position) {
      for (const node of nodes) {
        if (position <= node.textContent.length) return [node.firstChild, position];
        position -= node.textContent.length;
      }
      return [editor.current, editor.current.childNodes.length];
    }
    range.setStart(...resolve(start));
    range.setEnd(...resolve(end));
    editor.current.focus({ preventScroll: true });
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
  }
  useLayoutEffect(() => {
    render();
    controls.current = { format(patch) {
      const [start, end] = rangeIn(editor.current) ?? selection.current ?? [0, 0];
      const wholeKeys = ['align', 'letterSpacing', 'lineHeight'];
      const formatting = Object.fromEntries(Object.entries(patch).filter(([key]) => !wholeKeys.includes(key)));
      const whole = start === end ? patch : Object.fromEntries(Object.entries(patch).filter(([key]) => wholeKeys.includes(key)));
      draft.current = { ...draft.current, ...whole, runs: start === end ? draft.current.runs :
        styleCharacters(draft.current, start, end, formatting) };
      Object.assign(editor.current.style, {
        fontFamily: textFontFamily(draft.current.font), fontSize: `${draft.current.size * scale}px`,
        color: draft.current.color, fontWeight: draft.current.weight, fontStyle: draft.current.italic ? 'italic' : 'normal',
        textTransform: draft.current.uppercase ? 'uppercase' : 'none', textAlign: draft.current.align,
        letterSpacing: `${(draft.current.letterSpacing ?? 0) * scale}px`, lineHeight: draft.current.lineHeight ?? 1.13,
        textDecoration: [draft.current.underline && 'underline', draft.current.strikethrough && 'line-through'].filter(Boolean).join(' ') || 'none',
      });
      selection.current = [start, end];
      render();
      readSelection();
    } };
    return () => { controls.current = null; };
  }, [scale]);
  function insertText(text) {
    const [start, end] = rangeIn(editor.current) ?? [draft.current.text.length, draft.current.text.length];
    draft.current = replaceStyledText(draft.current, draft.current.text.slice(0, start) + text + draft.current.text.slice(end));
    selection.current = [start + text.length, start + text.length];
    render();
  }
  return <div ref={editor} className="edit-text" contentEditable role="textbox" aria-multiline="true" aria-label="Edit text"
    style={{
      fontFamily: textFontFamily(draft.current?.font ?? item.font), fontSize: (draft.current?.size ?? item.size) * scale,
      fontWeight: draft.current?.weight ?? item.weight, fontStyle: draft.current?.italic ? 'italic' : 'normal',
      textAlign: draft.current?.align ?? item.align, color: draft.current?.color ?? item.color,
      textTransform: draft.current?.uppercase ? 'uppercase' : 'none',
      letterSpacing: (draft.current?.letterSpacing ?? 0) * scale, lineHeight: draft.current?.lineHeight ?? 1.13,
    }}
    onInput={() => { draft.current = replaceStyledText(draft.current, editor.current.textContent); selection.current = rangeIn(editor.current); }}
    onPaste={(event) => { event.preventDefault(); insertText(event.clipboardData.getData('text/plain')); }}
    onSelect={readSelection}
    onBlur={(event) => {
      if (!event.relatedTarget?.closest?.('.property-bar')) finish(false);
    }}
    onKeyDown={(event) => {
      if (event.key === 'Escape' || ((event.metaKey || event.ctrlKey) && event.key === 'Enter')) {
        event.preventDefault(); event.stopPropagation(); finish(true);
      } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault(); insertText('\n');
      }
    }} />;
}

function NumberControl({ label, value, min = 8, max = 1200, step = 1, commit, disabled }) {
  const display = Number(value.toFixed(step === 1 ? 0 : 2));
  return <input type="number" aria-label={label} title={label} min={min} max={max} step={step} key={value} defaultValue={display} disabled={disabled}
    onBlur={(event) => {
      const next = event.currentTarget.valueAsNumber;
      if (event.currentTarget.validity.valid && Number.isFinite(next) && next !== display) commit(next);
      else event.currentTarget.value = display;
    }}
    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />;
}

function Toolbar({ selected, editingText, edit, editText, startEditing, openCrop, openReplace, openEffects, addOverlay, openPosition, positionOpen, pickLayer, fit }) {
  const [expanded, setExpanded] = useState(false);
  if (!selected) return null;
  const locked = selected.locked;
  const text = editingText || (selected.type === 'text' ? selected : null);
  return <div className="property-bar" data-type={text ? 'text' : selected.type} data-expanded={expanded}
    onPointerDown={(event) => { if (editingText && event.target.closest('button') && !event.target.closest('[aria-expanded]')) event.preventDefault(); }}>
    <fieldset disabled={locked} className="property-controls">
      <div className="property-secondary">
      {text && <>
        <select aria-label="Font family" value={text.font} onChange={(event) => editText({ font: event.target.value })}>
          {fonts.map((font) => <option key={font}>{font}</option>)}
        </select>
        <ToolButton label="Decrease font size" onClick={() => editText({ size: Math.max(8, text.size - 1) })}><Minus size={14} /></ToolButton>
        <NumberControl label="Font size" value={text.size} step={0.01} commit={(size) => editText({ size })} />
        <ToolButton label="Increase font size" onClick={() => editText({ size: Math.min(1200, text.size + 1) })}><Plus size={14} /></ToolButton>
      </>}
      {selected.type !== 'image' && <label className="color-control" title={text ? 'Text color' : 'Fill color'}>
        <input aria-label="Element color" type="color" value={text?.color ?? selected.color} onChange={(event) => (text ? editText : edit)({ color: event.target.value })} />
      </label>}
      {text && <>
        <ToolButton label="Bold" pressed={text.weight >= 700} onClick={() => editText({ weight: text.weight >= 700 ? 400 : 800 })}><Bold size={17} /></ToolButton>
        <ToolButton label="Italic" pressed={!!text.italic} onClick={() => editText({ italic: !text.italic })}><Italic size={16} /></ToolButton>
        <ToolButton label="Underline" pressed={!!text.underline} onClick={() => editText({ underline: !text.underline })}><Underline size={16} /></ToolButton>
        <ToolButton label="Strikethrough" pressed={!!text.strikethrough} onClick={() => editText({ strikethrough: !text.strikethrough })}><Strikethrough size={16} /></ToolButton>
        <ToolButton label="Uppercase" pressed={!!text.uppercase} onClick={() => editText({ uppercase: !text.uppercase })}><CaseUpper size={17} /></ToolButton>
        {[['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]].map(([align, Icon]) =>
          <ToolButton label={`Align ${align}`} key={align} pressed={text.align === align} onClick={() => editText({ align })}><Icon size={17} /></ToolButton>)}
        <label className="spacing-control" title="Letter spacing in pixels">Tracking
          <NumberControl label="Letter spacing" value={text.letterSpacing ?? 0} min={-10} max={40} step={0.1}
            commit={(letterSpacing) => editText({ letterSpacing })} /></label>
        <label className="spacing-control" title="Line height multiplier">Leading
          <NumberControl label="Line height" value={text.lineHeight ?? 1.13} min={0.7} max={3} step={0.01}
            commit={(lineHeight) => editText({ lineHeight })} /></label>
      </>}
      {selected.type !== 'text' && <button className="toolbar-text" onClick={openEffects}>{selected.type === 'image' ? 'Mask' : 'Effects'}</button>}
      {selected.type === 'image' && <>
        <button className="toolbar-text" onClick={addOverlay}>Add fade</button>
        <ToolButton label="Flip horizontally" pressed={!!selected.flipX} onClick={() => edit({ flipX: !selected.flipX })}><FlipHorizontal2 size={16} /></ToolButton>
        <ToolButton label="Flip vertically" pressed={!!selected.flipY} onClick={() => edit({ flipY: !selected.flipY })}><FlipVertical2 size={16} /></ToolButton>
      </>}
      {selected.type === 'shape' && !text && <>
        <label className="color-control" title="Border color">
          <input aria-label="Border color" type="color" value={selected.stroke ?? '#000000'}
            onChange={(event) => edit({ stroke: event.target.value, strokeWidth: selected.strokeWidth || 1 })} />
        </label>
        <label className="opacity-control"><span>Border</span>
          <NumberControl label="Border width" min={0} max={200} value={selected.strokeWidth ?? 0} commit={(strokeWidth) => edit({ strokeWidth })} />
        </label>
        {selected.kind === 'Rectangle' && <label className="opacity-control"><span>Corners</span>
          <NumberControl label="Corner radius" min={0} max={4000} value={selected.corner ?? 0} commit={(corner) => edit({ corner })} />
        </label>}
      </>}
      <label className="opacity-control"><span>Transparency</span>
        <NumberControl label="Opacity percent" value={(selected.opacity ?? 1) * 100} min={0} max={100} commit={(value) => edit({ opacity: value / 100 })} />
      </label>
      </div>
      {(selected.type === 'text' || selected.type === 'shape') && <button className="toolbar-text" onClick={startEditing}>Edit text</button>}
      {selected.type === 'image' && <>
        <button className="toolbar-text" onClick={openCrop}><Crop size={15} /> Crop</button>
        <button className="toolbar-text" onClick={openReplace}>Replace</button>
      </>}
    </fieldset>
    {fit && <button className="toolbar-text quick-fit" onClick={fit}>Fit text</button>}
    {pickLayer && <ToolButton label="Pick overlapping layer" onClick={pickLayer}><Layers size={17} /></ToolButton>}
    <button className="toolbar-text" aria-pressed={positionOpen} onClick={openPosition}>Position</button>
    <button className="icon-button toolbar-overflow" aria-label="More element options" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Ellipsis size={19} /></button>
  </div>;
}

function PositionPanel({ item, design, page, edit, arrange }) {
  const [keepRatio, setKeepRatio] = useState(false);
  if (!item) return <p>Select a layer to arrange or align it.</p>;
  const index = page.elements.indexOf(item);
  const front = index === page.elements.length - 1;
  const back = index === 0;
  const insets = visualInsets(item);
  const fields = [
    { label: 'Width', key: 'w', min: 1 },
    { label: 'Height', key: 'h', min: 1, disabled: item.type === 'text' },
    { label: 'Ratio', key: 'ratio' },
    { label: 'X', key: 'x', offset: insets.x }, { label: 'Y', key: 'y', offset: insets.y },
    { label: 'Rotate', key: 'rotation', min: -180, max: 180 },
  ];
  function setField(key, value) {
    const patch = { [key]: value };
    if (keepRatio && item.type !== 'text') {
      if (key === 'w') patch.h = item.h * value / item.w;
      if (key === 'h') patch.w = item.w * value / item.h;
    }
    edit(patch);
  }
  return <fieldset className="position-controls" disabled={item.locked}>
    <div className="position-grid">
      <button className="outline" disabled={front} onClick={() => arrange(moveById(page.elements, item.id, 1))}><ArrowUp size={14} /> Forward</button>
      <button className="outline" disabled={back} onClick={() => arrange(moveById(page.elements, item.id, -1))}><ArrowDown size={14} /> Backward</button>
      <button className="outline" disabled={front} onClick={() => arrange(moveToBoundary(page.elements, item.id, true))}>To front</button>
      <button className="outline" disabled={back} onClick={() => arrange(moveToBoundary(page.elements, item.id, false))}>To back</button>
    </div>
    <h3>Align to page</h3>
    <div className="position-grid">{alignToPage(item, design.width, design.height).sort(([a], [b]) => {
      const order = ['Top', 'Left', 'Middle', 'Center', 'Bottom', 'Right'];
      return order.indexOf(a) - order.indexOf(b);
    }).map(([label, patch]) => {
      const [[axis, value]] = Object.entries(patch);
      return <button className="outline" key={label} disabled={Math.abs(item[axis] - value) < 0.01} onClick={() => edit(patch)}>{label}</button>;
    })}</div>
    <h3>Advanced</h3>
    <div className="position-grid position-fields">
      {fields.map(({ label, key, min = -20000, max = 20000, offset = 0, disabled }) => key === 'ratio'
        ? <div className="ratio-field" key={key}><span>{label}</span>
          <ToolButton label="Lock aspect ratio" disabled={item.type === 'text'} pressed={keepRatio} onClick={() => setKeepRatio(!keepRatio)}><Lock size={15} /></ToolButton>
        </div> : <label key={key}>{label}<span className="position-number">
          <NumberControl label={`Position ${label}`} value={(item[key] ?? 0) - offset} disabled={disabled}
            min={min} max={max} step={0.01} commit={(value) => setField(key, value + offset)} />
          <span aria-hidden="true">{key === 'rotation' ? '°' : 'px'}</span>
        </span></label>)}
    </div>
  </fieldset>;
}

export function Editor({ design, save, createFromChat, goHome, openReference, storageError, saveStatus }) {
  const isReel = design.format === reelFormat.label && design.width === reelFormat.width && design.height === reelFormat.height;
  const reelTimeline = useMemo(() => isReel ? slideshowTimeline(design.pages, design.transition) : null,
    [isReel, design.pages, design.transition]);
  const pageName = isReel ? 'Slide' : 'Page';
  const [pageId, setPageId] = useState(design.pages[0].id);
  const [selectedIds, setSelectedIds] = useState([]);
  const [tool, setTool] = useState(null);
  const [chatOpened, setChatOpened] = useState(false);
  const [circling, setCircling] = useState(false);
  const [loop, setLoop] = useState([]);
  const loopPoints = useRef([]);
  const [editing, setEditing] = useState(false);
  const textDraft = useRef(null);
  const textControls = useRef(null);
  const [editingStyle, setEditingStyle] = useState(null);
  const [overlapping, setOverlapping] = useState(false);
  const [layerSection, setLayerSection] = useState('');
  const [layerMultiSelect, setLayerMultiSelect] = useState(false);
  const [cropDraft, setCropDraft] = useState(null);
  const [cropImage, setCropImage] = useState(null);
  const [replaceId, setReplaceId] = useState(null);
  const [library, setLibrary] = useState([]);
  const [previousTool, setPreviousTool] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [assetQuery, setAssetQuery] = useState('');
  const [fileOpen, setFileOpen] = useState(false);
  const [pageOverview, setPageOverview] = useState(false);
  const [notes, setNotes] = useState(false);
  const [zoom, setZoom] = useState('fit');
  const [stageSize, setStageSize] = useState({ width: 780, height: 620 });
  const [motion, setMotion] = useState(null);
  const [history, setHistory] = useState({ past: [], future: [] });
  const [dialog, setDialog] = useState(null);
  const [exportType, setExportType] = useState(isReel ? 'mp4' : 'png');
  const [pdfPreset, setPdfPreset] = useState('digital');
  const [bleedMm, setBleedMm] = useState(3);
  const [cropMarks, setCropMarks] = useState(true);
  const [exportCheck, setExportCheck] = useState(null);
  const [exportScale, setExportScale] = useState(1);
  const [transparent, setTransparent] = useState(false);
  const [quality, setQuality] = useState(94);
  const [pageMode, setPageMode] = useState('all');
  const [customPageIds, setCustomPageIds] = useState([]);
  const [exportError, setExportError] = useState('');
  const [status, setStatus] = useState('');
  const [fontsReady, setFontsReady] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const exportRequest = useRef(null);
  useEffect(() => () => exportRequest.current?.abort(), []);
  const downloadUrl = dialog?.result?.url;
  useEffect(() => () => { if (downloadUrl) URL.revokeObjectURL(downloadUrl); }, [downloadUrl]);
  const stage = useRef(null);
  const drag = useRef(null);
  const fileInput = useRef(null);
  const pageFrame = useRef(null);
  const reelStrip = useRef(null);
  const shareButton = useRef(null);
  const returnFocus = useRef(null);
  const page = design.pages.find((item) => item.id === pageId) || design.pages[0];
  const issues = useMemo(() => page === fontsReady && !page.hidden ? layoutIssues(page, design) : [],
    [page, fontsReady, design.width, design.height]);
  const pageIndex = design.pages.indexOf(page);
  const chosenItems = page.elements.filter((item) => selectedIds.includes(item.id));
  const chosen = chosenItems.length === 1 ? chosenItems[0] : null;
  const selectedId = chosen?.id;
  const multiple = chosenItems.length > 1;
  const locked = page.locked || chosenItems.some((item) => item.locked);
  const sameGroup = multiple && chosenItems[0].groupId && chosenItems.every((item) => item.groupId === chosenItems[0].groupId);
  const arrangeUnits = multiple ? selectionUnits(chosenItems) : [];
  const cropItem = cropDraft?.item;
  const framedCrop = cropDraft && { ...cropFrame(cropDraft, 0), crop: motion?.changes.crop ?? cropDraft.crop };
  const activePage = cropItem || motion ? { ...page, elements: page.elements.map((item) => {
    if (cropItem?.id === item.id) return { ...item, ...framedCrop };
    if (motion?.items?.includes(item.id)) return { ...item, x: item.x + motion.dx, y: item.y + motion.dy };
    return motion?.id === item.id ? { ...item, ...motion.changes } : item;
  }) } : page;
  const selected = activePage.elements.find((item) => item.id === selectedId);
  const selectionBounds = chosenItems.length ? visualBounds(activePage.elements.filter((item) => selectedIds.includes(item.id))) : null;
  const overlappingLayers = selectionBounds ? [...page.elements].reverse().filter((item) => {
    const box = visualBounds([item]);
    return box.x < selectionBounds.x + selectionBounds.w && box.x + box.w > selectionBounds.x &&
      box.y < selectionBounds.y + selectionBounds.h && box.y + box.h > selectionBounds.y;
  }) : [];
  const canPickLayer = overlappingLayers.length > 1;
  const sections = [...new Set(page.elements.map((item) => item.section).filter(Boolean))];
  const sectionFilter = sections.includes(layerSection) ? layerSection : '';
  const layerRows = [...page.elements].reverse().filter((item) => {
    if (sectionFilter && item.section !== sectionFilter) return false;
    return !overlapping || !selectionBounds || selectedIds.includes(item.id) || overlappingLayers.includes(item);
  });
  const canvas = useCanvas(design, editing ? { ...activePage, elements: activePage.elements.flatMap((item) => {
    if (item.id !== selectedId) return [item];
    return item.type === 'shape' ? [{ ...item, caption: undefined }] : [];
  }) } : activePage);
  const margin = stageSize.width < 420 ? (stageSize.width < 310 ? 24 : 48) : 80;
  const baseScale = Math.min(Math.max(1, stageSize.width - margin) / design.width, Math.max(1, stageSize.height - 116) / design.height, 1);
  const scale = zoom === 'fit' ? baseScale : zoom / 100;
  const uploaded = [...new Map([
    ...design.pages.flatMap((item) => item.elements.filter((element) => element.type === 'image' && element.src.startsWith('data:'))),
    ...library,
  ].map((asset) => [asset.src, asset])).values()];

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!cropItem) return;
    let current = true;
    preparePage({ elements: [cropItem] }).then((images) => { if (current) setCropImage(images.get(cropItem.src)); });
    return () => { current = false; };
  }, [cropItem]);
  useEffect(() => {
    const frame = pageFrame.current;
    if (frame && stage.current) stage.current.scrollTop = Math.max(0, frame.offsetTop - 18);
  }, [page.id, pageIndex]);
  useEffect(() => {
    const strip = reelStrip.current;
    const active = strip?.querySelector('[aria-current]');
    if (!active) return;
    const bounds = strip.getBoundingClientRect();
    const slide = active.getBoundingClientRect();
    if (slide.left < bounds.left) strip.scrollLeft += slide.left - bounds.left - 3;
    if (slide.right > bounds.right) strip.scrollLeft += slide.right - bounds.right + 3;
  }, [page.id, pageIndex]);
  useEffect(() => {
    let active = true;
    prepareFonts(page).then(() => { if (active) setFontsReady(page); });
    return () => { active = false; };
  }, [page]);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(''), 4500);
    return () => clearTimeout(timer);
  }, [status]);

  function commit(next) {
    setHistory(({ past }) => ({ past: [...past.slice(-39), design], future: [] }));
    save(next);
  }
  function undo() {
    const previous = history.past.at(-1);
    if (!previous) return;
    setHistory(({ past, future }) => ({ past: past.slice(0, -1), future: [design, ...future] }));
    save(previous);
    setEditing(false);
  }
  function redo() {
    const next = history.future[0];
    if (!next) return;
    setHistory(({ past, future }) => ({ past: [...past, design], future: future.slice(1) }));
    save(next);
    setEditing(false);
  }
  function editPage(patch, id = page.id) {
    const target = design.pages.find((item) => item.id === id);
    if (target?.locked && ['elements', 'background', 'title', 'notes', 'duration'].some((key) => key in patch)) return;
    commit({ ...design, pages: design.pages.map((item) => item.id === id ? { ...item, ...patch } : item) });
  }
  function editItem(id, patch, allowLocked = false) {
    const item = page.elements.find((element) => element.id === id);
    if (!item || (item.locked && !allowLocked)) return;
    const next = { ...item, ...patch };
    if (item.type === 'text' && ['text', 'runs', 'w', 'size', 'font', 'italic', 'uppercase', 'weight', 'letterSpacing', 'lineHeight'].some((key) => key in patch)) {
      next.h = textHeight(next);
    }
    editPage({ elements: page.elements.map((element) => element.id === id ? next : element) });
  }
  function choose(id) {
    setSelectedIds(id ? [id] : []);
    setEditing(false);
  }
  function previewFit(id) {
    const fitted = fitLayerText(page, design, id);
    if (!fitted) return setStatus('Fit could not clear this issue at a readable size. Move or resize the text box manually.');
    setDialog({ type: 'fit', base: page, fitted });
  }
  function pointerLayers(event, board) {
    return document.elementsFromPoint(event.clientX, event.clientY)
      .filter((target) => target.matches('.canvas-target') && board.contains(target))
      .map((target) => target.dataset.layerId);
  }
  function showLayerPicker(ids = overlappingLayers.map((item) => item.id)) {
    setDialog({ type: 'layer-picker', ids });
  }
  function startTextEditing(item = chosen) {
    if (!item || page.locked || page.hidden || item.locked) return;
    const caption = item.type === 'shape' ? {
      font: fonts[1], size: Math.max(10, Math.min(item.w, item.h) * 0.18), weight: 400,
      align: 'center', color: '#222131', text: '', ...item.caption,
    } : item;
    textDraft.current = caption;
    setEditingStyle(caption);
    setEditing(true);
  }
  function editTextStyle(patch) {
    if (editing && textControls.current) {
      textControls.current.format(patch);
    } else editItem(selectedId, patch);
  }
  function finishTextEditing(focusBoard) {
    const draft = textDraft.current;
    if (!chosen || !draft) return;
    textDraft.current = null;
    const original = chosen.type === 'shape' ? chosen.caption : chosen;
    if (draft && (original || draft.text)) {
      const keys = ['text', 'runs', 'font', 'size', 'color', 'weight', 'italic', 'align', 'uppercase', 'underline', 'strikethrough', 'letterSpacing', 'lineHeight'];
      const patch = Object.fromEntries(keys.filter((key) => draft[key] !== undefined).map((key) => [key, draft[key]]));
      if (keys.some((key) => JSON.stringify(original?.[key] ?? (key === 'runs' ? [] : null)) !== JSON.stringify(patch[key] ?? (key === 'runs' ? [] : null)))) {
        editItem(chosen.id, chosen.type === 'shape' ? { caption: patch } : patch);
      }
    }
    setEditing(false);
    if (focusBoard) requestAnimationFrame(() => pageFrame.current?.querySelector('.artboard')?.focus({ preventScroll: true }));
  }
  function chooseLayer(item, extend = false) {
    const ids = item.groupId ? page.elements.filter((layer) => layer.groupId === item.groupId).map((layer) => layer.id) : [item.id];
    setSelectedIds((current) => !extend ? ids : ids.every((id) => current.includes(id))
      ? current.filter((id) => !ids.includes(id)) : [...new Set([...current, ...ids])]);
    setEditing(false);
  }
  function changeSelection(update) {
    editPage({ elements: page.elements.map((item) => selectedIds.includes(item.id) ? update(item) : item) });
  }
  function toggleGroup() {
    const groupId = sameGroup ? undefined : uid();
    changeSelection((item) => ({ ...item, groupId }));
  }
  function alignSelection(axis, fraction) {
    const size = axis === 'x' ? 'w' : 'h';
    const line = selectionBounds[axis] + selectionBounds[size] * fraction;
    const shifts = new Map(arrangeUnits.flatMap((unit) => unit.members.map(({ id }) =>
      [id, { [axis]: line - unit[axis] - unit[size] * fraction }])));
    applyArrange(shifts);
  }
  function distributeSelection(axis) {
    const offsets = distributeOffsets(arrangeUnits, axis);
    const shifts = new Map(arrangeUnits.flatMap((unit) => unit.members.map(({ id }) => [id, { [axis]: offsets.get(unit.id) }])));
    applyArrange(shifts);
  }
  function applyArrange(shifts) {
    if (locked || page.hidden || ![...shifts.values()].some(({ x, y }) => Math.abs(x ?? 0) > 0.001 || Math.abs(y ?? 0) > 0.001)) return;
    changeSelection((item) => {
      const { x = 0, y = 0 } = shifts.get(item.id) ?? {};
      return x || y ? { ...item, x: item.x + x, y: item.y + y } : item;
    });
  }
  function tidy() {
    const shifts = tidySelection(arrangeUnits, design);
    if (!shifts) return setStatus('These items don’t fit in one row or column. Resize them or tidy a smaller selection.');
    applyArrange(shifts);
  }
  function choosePage(id) {
    setPageId(id);
    setLayerSection('');
    setLayerMultiSelect(false);
    choose(null);
  }
  function openPanel(next) {
    if (cropDraft) closeCrop(false);
    if (next === 'chat') setChatOpened(true);
    if (next !== 'chat' || tool === 'chat') setCircling(false);
    setReplaceId(null);
    setAssetQuery('');
    setTool(tool === next ? null : next);
  }
  function lassoPoint(event) {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(design.width, (event.clientX - box.left) / scale)),
      y: Math.max(0, Math.min(design.height, (event.clientY - box.top) / scale)) };
  }
  function openCrop() {
    if (!chosen || chosen.locked) return;
    returnFocus.current = document.activeElement;
    setPreviousTool(tool);
    setCropImage(null);
    setCropDraft({ item: chosen, ...cropFrame(chosen, 0), aspect: chosen.cropAspect ?? 'free', crop: chosen.crop ?? centeredCrop });
    setTool('crop');
  }
  function addOverlay() {
    if (!chosen || chosen.type !== 'image' || locked || page.hidden) return;
    const overlay = makePhotoFade(chosen);
    editPage({ elements: page.elements.flatMap((item) => item.id === chosen.id ? [item, overlay] : [item]) });
    choose(overlay.id);
    setTool('effects');
  }
  function closeCrop(apply) {
    if (apply && cropDraft) {
      const { item, crop } = cropDraft;
      const frame = cropFrame(cropDraft, 0);
      const cropAspect = cropDraft.aspect;
      if (Object.keys(frame).some((key) => frame[key] !== item[key]) || cropAspect !== (item.cropAspect ?? 'free')
        || JSON.stringify(crop) !== JSON.stringify(item.crop ?? centeredCrop)) {
        editItem(item.id, { ...frame, crop, cropAspect });
      }
    }
    setCropDraft(null);
    setMotion(null);
    setCropImage(null);
    setTool(previousTool);
    returnFocus.current?.focus();
  }
  function openReplace() {
    if (!chosen || chosen.locked) return;
    returnFocus.current = document.activeElement;
    setAssetQuery('');
    setReplaceId(chosen.id);
    setPreviousTool(tool);
    setTool('photos');
  }
  function chooseAsset(asset) {
    if (!replaceId) {
      addItem({ type: 'image', label: asset.label, src: asset.src });
      return;
    }
    if (chosen?.id !== replaceId) return;
    if (asset.src !== chosen.src) editItem(replaceId, { src: asset.src, label: asset.label, crop: centeredCrop, cropAspect: 'free' });
    setReplaceId(null);
    setTool(previousTool);
    requestAnimationFrame(() => returnFocus.current?.focus());
  }
  function addItem(attributes) {
    const w = attributes.w || Math.round(design.width * 0.31);
    const h = attributes.h || Math.round(design.height * 0.32);
    const item = { ...attributes, id: uid(), x: Math.round((design.width - w) / 2), y: Math.round((design.height - h) / 2), w, h };
    editPage({ elements: [...page.elements, item] });
    choose(item.id);
    return item;
  }
  function addText(text, relativeSize) {
    const size = Math.max(8, Math.round(Math.min(design.height, design.width) * relativeSize));
    const item = addItem({ type: 'text', text, w: Math.round(design.width * 0.66), h: size * 1.17 + 7, size, font: fonts[0],
      weight: relativeSize >= 0.045 ? 800 : 400, align: 'center', color: '#252239' });
    startTextEditing(item);
  }
  function removeSelected() {
    if (!chosenItems.length || locked) return;
    editPage({ elements: page.elements.filter((item) => !selectedIds.includes(item.id)) });
    choose(null);
  }
  function duplicateSelected() {
    if (!chosenItems.length || locked) return;
    const groups = new Map();
    const copies = chosenItems.map((item) => {
      if (item.groupId && !groups.has(item.groupId)) groups.set(item.groupId, uid());
      return { ...item, id: uid(), groupId: groups.get(item.groupId), x: item.x + 18, y: item.y + 18 };
    });
    editPage({ elements: [...page.elements, ...copies] });
    setSelectedIds(copies.map((item) => item.id));
    setEditing(false);
  }
  function addPage(duplicate, position = pageIndex) {
    const source = design.pages[position];
    const next = duplicate ? copyPage({ ...source, title: source.title ? `${source.title} copy`.slice(0, 100) : '' })
      : copyPage({ background: '#ffffff', elements: [] });
    const pages = [...design.pages.slice(0, position + 1), next, ...design.pages.slice(position + 1)];
    commit({ ...design, pages });
    choosePage(next.id);
  }
  function deletePage(id, index) {
    if (design.pages.length < 2) return;
    const next = design.pages.filter((item) => item.id !== id);
    if (id === page.id) choosePage(next[Math.min(index, next.length - 1)].id);
    commit({ ...design, pages: next });
  }
  function applyTemplate(template) {
    const sx = design.width / template.width;
    const sy = design.height / template.height;
    const elements = copyPage(template).elements.map((e) => ({ ...e, x: e.x * sx, y: e.y * sy, w: e.w * sx, h: e.h * sy,
      ...(e.type === 'text' ? { size: e.size * Math.min(sx, sy) } : {}) }));
    if (page.elements.length > 0) setDialog({ type: 'template', template, elements });
    else { editPage({ background: template.background, elements }); choose(null); }
  }
  function startDrag(event, item, mode, handle) {
    if (event.button !== 0 || editing || page.locked || drag.current || replaceId || (cropDraft && mode !== 'crop')) return;
    event.preventDefault();
    event.stopPropagation();
    const board = event.currentTarget.closest('.artboard');
    board.focus({ preventScroll: true });
    if (mode === 'move' && (event.metaKey || event.ctrlKey)) {
      const hits = pointerLayers(event, board);
      if (hits.length) choose(hits[(hits.findIndex((id) => selectedIds.includes(id)) + 1) % hits.length]);
      return;
    }
    if (mode === 'move' && event.shiftKey) { chooseLayer(item, true); return; }
    const moving = mode === 'move' && selectedIds.includes(item.id) ? chosenItems
      : mode === 'move' && item.groupId ? page.elements.filter((layer) => layer.groupId === item.groupId) : [item];
    setSelectedIds(moving.map((layer) => layer.id));
    if (moving.some((layer) => layer.locked) || (mode === 'crop' && !cropImage)) return;
    const { left, top } = board.getBoundingClientRect();
    drag.current = {
      item, mode, handle, scale, pointer: event.pointerId, x: event.clientX, y: event.clientY,
      cx: left + (item.x + item.w / 2) * scale, cy: top + (item.y + item.h / 2) * scale,
      target: event.currentTarget, changes: null,
      items: moving.length > 1 ? moving.map((layer) => layer.id) : null,
      bounds: visualBounds(moving),
      targets: mode === 'move' ? [{ x: 0, y: 0, w: design.width, h: design.height }, ...page.elements
        .filter((layer) => !moving.includes(layer)).map((layer) => visualBounds([layer]))] : [],
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveDrag(event) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointer) return;
    let dx = (event.clientX - state.x) / state.scale;
    let dy = (event.clientY - state.y) / state.scale;
    const { item, mode, handle } = state;
    let guides;
    if (mode === 'move' && (dx || dy)) {
      const axis = event.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : null;
      if (axis === 'x') dy = 0;
      if (axis === 'y') dx = 0;
      if (!event.altKey) {
        const snapped = snapMove(state.bounds, state.targets, dx, dy, 5 / state.scale);
        if (axis !== 'y') dx = snapped.dx;
        if (axis !== 'x') dy = snapped.dy;
        guides = { x: axis === 'y' ? undefined : snapped.guideX, y: axis === 'x' ? undefined : snapped.guideY };
      }
    }
    if (state.items) {
      state.changes = dx || dy ? { items: state.items, dx, dy } : null;
      setMotion(state.changes ? { ...state.changes, guides } : null);
      return;
    }
    if (!dx && !dy && !state.changes) return;
    if (mode === 'crop') {
      state.changes = { crop: panCrop(item, cropImage, dx, dy) };
      setMotion({ id: item.id, changes: state.changes });
      return;
    }
    let changes;
    if (mode === 'rotate') {
      const initial = Math.atan2(state.y - state.cy, state.x - state.cx);
      const current = Math.atan2(event.clientY - state.cy, event.clientX - state.cx);
      const angle = (item.rotation ?? 0) + (current - initial) * 180 / Math.PI;
      const step = event.shiftKey ? 15 : 0.01;
      const snapped = Math.round(angle / step) * step;
      changes = { rotation: Number(((((snapped + 180) % 360 + 360) % 360) - 180).toFixed(2)) };
    } else if (mode === 'resize') {
      const multiplier = event.altKey ? 2 : 1;
      changes = resizeFromCorner(item, dx * multiplier, dy * multiplier, handle.every(Boolean) && !event.shiftKey, handle);
      if (item.type === 'text') changes.h = textHeight({ ...item, ...changes });
      if (event.altKey) {
        changes.x = item.x + (item.w - changes.w) / 2;
        changes.y = item.y + (item.h - changes.h) / 2;
      }
    } else {
      changes = { x: item.x + dx, y: item.y + dy };
    }
    state.changes = Object.entries(changes).some(([key, value]) => typeof value !== 'number'
      || Math.abs((item[key] ?? 0) - value) > 0.000001) ? changes : null;
    setMotion(state.changes ? { id: item.id, changes: state.changes, guides } : null);
  }
  function endDrag(event) {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointer) return;
    drag.current = null;
    setMotion(null);
    if (event.type !== 'pointerup' || !state.changes) return;
    if (state.mode === 'crop') setCropDraft((draft) => draft && { ...draft, ...state.changes });
    else if (state.items) {
      const { dx, dy } = state.changes;
      editPage({ elements: page.elements.map((item) => state.items.includes(item.id)
        ? { ...item, x: item.x + dx, y: item.y + dy } : item) });
    }
    else editItem(state.item.id, state.changes);
  }

  function handleKeyboard(event) {
    if (event.key === 'Escape' && drag.current) {
      event.preventDefault();
      const { target, pointer } = drag.current;
      drag.current = null;
      setMotion(null);
      if (target.hasPointerCapture(pointer)) target.releasePointerCapture(pointer);
      return;
    }
    if (event.key === 'Escape' && cropDraft) { event.preventDefault(); closeCrop(false); return; }
    if (event.key === 'Escape' && replaceId) { closePanel(); return; }
    if (event.key === 'Escape' && fileOpen) { setFileOpen(false); return; }
    if (dialog || cropDraft || replaceId || event.target.closest('button, input, textarea, select, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    if (command && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if (command && key === 'y') { event.preventDefault(); redo(); }
    else if (chosenItems.length && command && key === 'd') { event.preventDefault(); duplicateSelected(); }
    else if (key === 'escape') choose(null);
    else if (chosenItems.length && (key === 'delete' || key === 'backspace')) { event.preventDefault(); removeSelected(); }
    else if (chosen && !locked && key === 'enter' && chosen.type !== 'image') { event.preventDefault(); startTextEditing(); }
    else if (chosenItems.length && !locked && key.startsWith('arrow')) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      changeSelection((item) => ({ ...item, x: item.x + (key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0),
        y: item.y + (key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0) }));
    }
  }
  useEffect(() => {
    window.addEventListener('keydown', handleKeyboard);
    return () => window.removeEventListener('keydown', handleKeyboard);
  });

  function upload(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setStatus('Choose a PNG, JPG, WebP, or GIF smaller than 2 MB.');
      return;
    }
    setUploadProgress(0);
    const reader = new FileReader();
    reader.onprogress = (event) => {
      if (event.lengthComputable) setUploadProgress(Math.round(event.loaded / event.total * 100));
    };
    reader.onload = async () => {
      const asset = { type: 'image', label: file.name, src: reader.result };
      const images = await preparePage({ elements: [asset] });
      if (images.get(asset.src)) setLibrary((items) => [...items, asset]);
      else setStatus('Could not open that image.');
      setUploadProgress(null);
    };
    reader.onerror = () => { setUploadProgress(null); setStatus('Could not read that image.'); };
    reader.readAsDataURL(file);
  }

  async function download() {
    const request = new AbortController();
    exportRequest.current = request;
    setExporting(true);
    setExportProgress(0);
    setExportError('');
    try {
      const { blob, filename } = await exportSelection(design, selectedPageIds, exportType, {
        scale: exportScale, transparent, quality: quality / 100, print: printOptions, signal: request.signal, onProgress: setExportProgress,
      });
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      setDialog({ type: 'completed', result: { url, filename } });
    } catch (error) {
      if (!request.signal.aborted) setExportError(error instanceof Error ? error.message : 'Could not prepare the download.');
    }
    finally { exportRequest.current = null; setExporting(false); }
  }

  const pointer = { onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag, onLostPointerCapture: endDrag };
  const itemBounds = (item) => ({
    left: item.x * scale, top: item.y * scale, width: item.w * scale, height: item.h * scale,
    transform: item.rotation ? `rotate(${item.rotation}deg)` : undefined,
  });
  const layerName = (item) => item.type === 'text' ? item.text.trim().split('\n')[0] || 'Text' : item.label || item.kind;
  const editBlocked = !!cropDraft || !!replaceId;
  const positionOpen = ['position', 'layers'].includes(tool);
  const downloadablePages = design.pages.filter((item) => !item.hidden);
  const videoExport = exportType === 'mp4';
  const pagesForExport = useMemo(() => design.pages.filter((item) => !item.hidden && (videoExport || design.pages.length === 1 ||
    pageMode === 'all' || (pageMode === 'current' ? item.id === page.id : customPageIds.includes(item.id)))),
  [design.pages, page.id, pageMode, customPageIds, videoExport]);
  const selectedPageIds = pagesForExport.map((item) => item.id);
  const printOptions = exportType === 'pdf' && pdfPreset === 'print' ? { bleedMm, cropMarks } : undefined;
  const printGeometry = printOptions && printLayout(design, printOptions);
  const checkingExport = dialog?.type === 'export' && pagesForExport.length > 0;
  const shortBleed = checkingExport && printGeometry && pagesForExport.some((item) => hasShortBleed(item, design, printGeometry.bleedPx));
  const preflight = exportCheck?.pages === pagesForExport && exportCheck.type === exportType ? exportCheck : null;
  useEffect(() => {
    if (!checkingExport) { setExportCheck(null); return; }
    let active = true;
    const layout = Promise.all(pagesForExport.map(async (item) => {
      const images = await preparePage(item);
      return { layout: layoutIssues(item, { width: design.width, height: design.height }).length,
        missing: item.elements.filter((layer) => layer.type === 'image' && !images.get(layer.src)).length };
    }));
    const fonts = exportType === 'pdf' ? import('./pdf.js').then(({ checkPdfText }) => checkPdfText(pagesForExport)) : null;
    Promise.allSettled([layout, fonts]).then(([text, pdf]) => {
      if (active) setExportCheck({
        pages: pagesForExport, type: exportType,
        layoutIssues: text.status === 'fulfilled' ? text.value.reduce((sum, result) => sum + result.layout, 0) : 0,
        missing: text.status === 'fulfilled' ? text.value.reduce((sum, result) => sum + result.missing, 0) : 0,
        pdf: pdf.status === 'fulfilled' ? pdf.value : null,
        incomplete: text.status === 'rejected' || pdf.status === 'rejected',
      });
    });
    return () => { active = false; };
  }, [checkingExport, pagesForExport, exportType, design.width, design.height]);
  const hasExportContent = downloadablePages.some((item) => item.elements.length || item.background !== '#ffffff');
  const maxExportScale = Math.max(1, Math.floor(8000 / Math.max(design.width, design.height)));
  const photoAssets = stock.map(({ name, file }) => ({ label: name, src: art(file) }));

  function openDownload() {
    setFileOpen(false);
    setExportError('');
    setStatus('');
    setDialog({ type: 'export', back: dialog?.type === 'share' ? 'share' : null });
  }

  function closePublish() {
    if (exporting) return;
    setDialog(null);
    requestAnimationFrame(() => shareButton.current?.focus());
  }

  function closePanel() {
    setCircling(false);
    setLayerMultiSelect(false);
    if (cropDraft) closeCrop(false);
    else if (replaceId) {
      setReplaceId(null);
      setTool(previousTool);
      requestAnimationFrame(() => returnFocus.current?.focus());
    } else if (positionOpen) {
      setTool(previousTool);
    } else setTool(null);
  }

  function pageActions(item, index) {
    const name = pageName.toLowerCase();
    return <div className="page-actions">
      <ToolButton label={`Move ${name} ${isReel ? 'earlier' : 'up'}`} disabled={editBlocked || index === 0} onClick={() => commit({ ...design, pages: moveById(design.pages, item.id, -1) })}><ArrowUp size={15} /></ToolButton>
      <ToolButton label={`Move ${name} ${isReel ? 'later' : 'down'}`} disabled={editBlocked || index === design.pages.length - 1} onClick={() => commit({ ...design, pages: moveById(design.pages, item.id, 1) })}><ArrowDown size={15} /></ToolButton>
      <ToolButton label={`${item.hidden ? 'Show' : 'Hide'} ${name}`} pressed={!!item.hidden} disabled={editBlocked} onClick={() => {
        editPage({ hidden: !item.hidden }, item.id);
        if (item.id === page.id) choose(null);
      }}>{item.hidden ? <Eye size={15} /> : <EyeOff size={15} />}</ToolButton>
      <ToolButton label={`${item.locked ? 'Unlock' : 'Lock'} ${name}`} pressed={!!item.locked} disabled={editBlocked} onClick={() => {
        editPage({ locked: !item.locked }, item.id);
        if (item.id === page.id) choose(null);
      }}>{item.locked ? <Lock size={15} /> : <Unlock size={15} />}</ToolButton>
      <ToolButton label={`Duplicate ${name}`} disabled={editBlocked} onClick={() => addPage(true, index)}><Copy size={15} /></ToolButton>
      <ToolButton label={`Delete ${name}`} disabled={editBlocked || design.pages.length === 1}
        description={design.pages.length === 1 ? `Keep at least one ${name} in the design` : undefined} onClick={() => deletePage(item.id, index)}><Trash2 size={15} /></ToolButton>
    </div>;
  }

  return <div className="editor" onBlur={(event) => {
    if (editing && event.target.closest?.('.property-bar') && !event.relatedTarget?.closest?.('.property-bar, .edit-text')) finishTextEditing(false);
  }}>
    <header className="editor-top">
      <ToolButton label="Back to home" onClick={goHome}><House size={20} /></ToolButton>
      <div className="editor-file">
        <button className="header-text" aria-expanded={fileOpen} disabled={editBlocked} onClick={() => setFileOpen(!fileOpen)}>File <ChevronDown size={13} /></button>
        {fileOpen && <div className="file-menu" onBlur={(event) => {
          if (!event.currentTarget.parentElement.contains(event.relatedTarget)) setFileOpen(false);
        }}>
          <button onClick={openDownload}><Download size={16} />Download</button>
          <label><span>Page color</span><input type="color" aria-label="Page color" value={page.background}
            disabled={page.locked || page.hidden} onChange={(event) => editPage({ background: event.target.value })} /></label>
        </div>}
      </div>
      <span className="header-divider" />
      <ToolButton label="Undo" disabled={editBlocked || !history.past.length} onClick={undo}><Undo2 size={19} /></ToolButton>
      <ToolButton label="Redo" disabled={editBlocked || !history.future.length} onClick={redo}><Redo2 size={19} /></ToolButton>
      <span className="saved-state" role="status" aria-label={saveStatus} title={saveStatus}>{storageError ? <CloudOff size={17} /> : <Cloud size={17} />}</span>
      <input className="design-name" key={design.title} defaultValue={design.title} aria-label="Design name" maxLength={100}
        onBlur={(event) => {
          const title = event.currentTarget.value.trim() || 'Untitled design';
          event.currentTarget.value = title;
          if (title !== design.title) commit({ ...design, title });
        }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
      <button className="download-button" ref={shareButton} aria-label="Share" aria-expanded={dialog?.type === 'share' || dialog?.type === 'export'}
        disabled={editBlocked} onClick={() => { setFileOpen(false); setDialog(dialog ? null : { type: 'share' }); }}><span>Share</span><Download size={16} /></button>
    </header>

    <div className="editor-body" data-reel={isReel ? '' : undefined} data-position={positionOpen ? selected?.type ?? 'multiple' : undefined}
      data-pages={!isReel && design.pages.length > 1 ? 'multiple' : 'single'}>
      <nav className="tool-rail" aria-label={replaceId ? 'Replacement sources' : 'Editor tools'}>
        {(replaceId ? ['uploads', 'photos'].map((key) => tools.find((entry) => entry.key === key)) : tools).map(({ key, label, Icon }) =>
          <button key={key} disabled={!!cropDraft} aria-pressed={tool === key} onClick={() => {
            if (replaceId) { setTool(key); setAssetQuery(''); }
            else openPanel(key);
          }}><Icon size={21} />{label}</button>)}
      </nav>
      {chatOpened && <aside className="editor-panel chat-panel" aria-label="Design chat" hidden={tool !== 'chat'}>
        <div className="panel-heading"><h2><Sparkles size={17} /> Design chat</h2>
          <ToolButton label="Close design chat" onClick={closePanel}><X size={18} /></ToolButton></div>
        <ChatPanel design={design} page={page} selected={chosenItems} circle={circling && tool === 'chat'}
          toggleCircle={!page.hidden && !page.locked ? () => { if (editing) finishTextEditing(false); setCircling(!circling); } : undefined}
          chooseLayer={(id) => setSelectedIds((ids) => ids.filter((target) => target !== id))}
          openReference={openReference} create={createFromChat} apply={(revision) => { editPage({ elements: revision.elements }); choose(null); }} />
      </aside>}
      {tool && tool !== 'chat' && <aside className={`editor-panel ${tool === 'crop' ? 'crop-panel' : ''}`} aria-label={tool === 'layout' ? 'Layout check' : replaceId ? 'Replace' : tool === 'crop' ? 'Crop' : positionOpen ? 'Position' : tool === 'effects' ? 'Effects' : tools.find((entry) => entry.key === tool)?.label}>
        {tool === 'crop' && cropDraft ? <CropPanel draft={cropDraft} image={cropImage}
          update={(patch) => setCropDraft((draft) => ({ ...draft, ...patch }))}
          apply={() => closeCrop(true)} close={() => closeCrop(false)} /> : <>
          <div className="panel-heading"><h2>{tool === 'layout' ? 'Layout check' : replaceId ? 'Replace' : positionOpen ? 'Position' : tool === 'effects' ? (chosen?.type === 'image' ? 'Photo mask' : 'Effects') : tools.find((entry) => entry.key === tool)?.label}</h2>
            <ToolButton label="Close panel" onClick={closePanel}><X size={18} /></ToolButton></div>
          {tool === 'layout' && (issues.length ? <ul className="layout-issues">{issues.map(({ id, reasons }) => {
            const item = page.elements.find((layer) => layer.id === id);
            return <li key={id}>
              <button className="outline" onClick={() => choose(id)}>{item.section && `${item.section} · `}{layerName(item)}</button>
              <p>{reasons.join(' ')}</p>
              <button className="outline" disabled={page.locked || item.locked || !!item.rotation} onClick={() => previewFit(id)}>Preview fit</button>
            </li>;
          })}</ul> : <p>{page === fontsReady ? 'No text layout issues on this page.' : 'Checking text layout…'}</p>)}
          {tool === 'effects' && (chosen && chosen.type !== 'text' && !locked && !page.hidden ?
            <EffectsPanel key={chosen.id} item={chosen} close={closePanel} apply={(patch) => { editItem(chosen.id, patch); closePanel(); }} /> :
            <p>Select an unlocked photo or shape.</p>)}
          {positionOpen && <div className="panel-tabs" aria-label="Position views">
            <button aria-pressed={tool === 'position'} onClick={() => setTool('position')}>Arrange</button>
            <button aria-pressed={tool === 'layers'} onClick={() => setTool('layers')}>Layers</button>
          </div>}
          {tool === 'position' && (multiple ? <fieldset className="position-controls" disabled={locked || !!sameGroup}>
            <h3>Align elements</h3>
            <div className="position-grid">
              {[['Left', 'x', 0], ['Center', 'x', 0.5], ['Right', 'x', 1],
                ['Top', 'y', 0], ['Middle', 'y', 0.5], ['Bottom', 'y', 1]].map(([label, axis, fraction]) =>
                <button className="outline" key={label} onClick={() => alignSelection(axis, fraction)}>{label}</button>)}
            </div>
            <h3>Space evenly</h3>
            <div className="position-grid">
              <button className="outline" disabled={arrangeUnits.length < 3} onClick={() => distributeSelection('x')}>Horizontally</button>
              <button className="outline" disabled={arrangeUnits.length < 3} onClick={() => distributeSelection('y')}>Vertically</button>
              <button className="outline" disabled={arrangeUnits.length < 3} onClick={tidy}>Tidy up</button>
            </div>
            <h3>Advanced</h3>
            <div className="position-fields">{[['Width', 'w'], ['Height', 'h'], ['X', 'x'], ['Y', 'y'], ['Rotate', 'rotation']].map(([label, key]) => {
              const first = chosenItems[0][key] ?? 0;
              return <label key={key}>{label}<input aria-label={`Position ${label}`} disabled
                value={chosenItems.every((item) => (item[key] ?? 0) === first) ? first : '--'} readOnly /></label>;
            })}</div>
          </fieldset> : <PositionPanel key={chosen?.id} item={chosen} design={design} page={page}
            edit={(patch) => editItem(selectedId, patch)} arrange={(elements) => editPage({ elements })} />)}
          {tool === 'templates' && <div className="panel-template-grid">{templates.filter((template) => !template.pages).map((template) =>
            <button className="panel-template" key={template.id} onClick={() => applyTemplate(template)}>
              <span style={{ backgroundColor: template.mat }}><Preview design={template} /></span><strong>{template.title}</strong>
            </button>)}</div>}
          {tool === 'elements' && <div className="shape-grid">{shapes.map(({ Icon, ...shape }) => <button key={shape.kind}
            onClick={() => addItem({ ...shape, type: 'shape', w: Math.round(Math.min(design.width, design.height) * 0.32), h: Math.round(Math.min(design.width, design.height) * 0.32) })}>
            <Icon size={39} fill={shape.color} color={shape.color} /><span>{shape.kind}</span></button>)}</div>}
          {tool === 'text' && <>
            <button className="primary wide" onClick={() => addText('Your text', 0.072)}><Plus size={18} /> Add a text box</button>
            <h3>Default text styles</h3>
            <button className="text-style heading-style" onClick={() => addText('Add a heading', 0.096)}>Add a heading</button>
            <button className="text-style subheading-style" onClick={() => addText('Add a subheading', 0.058)}>Add a subheading</button>
            <button className="text-style" onClick={() => addText('Add body text', 0.028)}>Add a little bit of body text</button>
          </>}
          {(tool === 'uploads' || tool === 'photos') && <>
            <input className="asset-search" type="search" placeholder={tool === 'uploads' ? 'Search uploads' : 'Search photos'}
              aria-label={tool === 'uploads' ? 'Search uploads' : 'Search photos'} value={assetQuery} onChange={(event) => setAssetQuery(event.target.value)} />
            {tool === 'uploads' && <button className="primary wide" disabled={uploadProgress !== null} onClick={() => fileInput.current.click()}>
              <Upload size={17} />{uploadProgress !== null ? 'Uploading…' : 'Upload files'}
            </button>}
            {tool === 'uploads' && uploadProgress !== null && <progress aria-label="Upload progress" max={100} value={uploadProgress} />}
            {tool === 'uploads' && !uploaded.length && <p>Uploaded images will appear here.</p>}
            <div className="stock-grid">{(tool === 'uploads' ? uploaded : photoAssets).filter((asset) => asset.label.toLowerCase().includes(assetQuery.trim().toLowerCase())).map((asset) =>
              <button aria-label={`${replaceId ? 'Replace with' : 'Add'} ${asset.label}`} key={asset.src} onClick={() => chooseAsset(asset)}>
                <img src={asset.src} alt={asset.label} />
              </button>)}</div>
          </>}
          {tool === 'layers' && (page.elements.length ? <>
            <div className="panel-tabs" aria-label="Layer filters">
              <button aria-pressed={!overlapping} onClick={() => setOverlapping(false)}>All</button>
              <button aria-pressed={overlapping} disabled={!selectionBounds} onClick={() => setOverlapping(true)}>Overlapping</button>
            </div>
            {sections.length > 0 && <label className="layer-section">Section
              <select value={sectionFilter} onChange={(event) => {
                setLayerSection(event.target.value);
                setOverlapping(false);
              }}>
                <option value="">All sections</option>
                {sections.map((section) => <option key={section}>{section}</option>)}
              </select>
            </label>}
            <button className="outline layer-multi-select" aria-pressed={layerMultiSelect}
              onClick={() => setLayerMultiSelect(!layerMultiSelect)}>Multi-select</button>
            <div className="layer-list">{layerRows.map((item) =>
            <div key={item.id} className={selectedIds.includes(item.id) ? 'layer-active' : ''}>
              <button className="layer-name" aria-pressed={selectedIds.includes(item.id)}
                onClick={(event) => event.shiftKey || layerMultiSelect ? chooseLayer(item, true) : choose(item.id)}>
                <span className="layer-thumbnail" style={item.type === 'shape' ? { backgroundColor: item.color } : undefined}>
                  {item.type === 'image' ? <img src={item.src} alt="" /> : item.type === 'text' ? <Type size={18} /> : <Shapes size={17} />}
                </span>
                <span>{layerName(item)}</span>{item.locked && <Lock size={13} />}
              </button>
              <ToolButton label={`Move ${layerName(item)} forward`} disabled={item.locked || item === page.elements.at(-1)} onClick={() => editPage({ elements: moveById(page.elements, item.id, 1) })}><ArrowUp size={14} /></ToolButton>
              <ToolButton label={`Move ${layerName(item)} backward`} disabled={item.locked || item === page.elements[0]} onClick={() => editPage({ elements: moveById(page.elements, item.id, -1) })}><ArrowDown size={14} /></ToolButton>
            </div>)}</div></> : <div className="panel-empty">This page has no layers yet.</div>)}
        </>}
      </aside>}
      <div className="editor-workspace">
        <div className="toolbar-slot">{multiple ? <div className="property-bar">
          <button className="toolbar-text" disabled={locked} onClick={toggleGroup}>{sameGroup ? 'Ungroup' : 'Group'}</button>
          {canPickLayer && <ToolButton label="Pick overlapping layer" onClick={() => showLayerPicker()}><Layers size={17} /></ToolButton>}
          <button className="toolbar-text" aria-pressed={positionOpen} onClick={() => positionOpen ? closePanel() : openPanel('position')}>Position</button>
        </div> : !cropDraft && <Toolbar key={selectedId} selected={locked && selected ? { ...selected, locked: true } : selected}
          editingText={editing ? editingStyle : null} edit={(patch) => editItem(selectedId, patch)} editText={editTextStyle}
          startEditing={() => editing ? finishTextEditing(true) : startTextEditing()} openCrop={openCrop} openReplace={openReplace} positionOpen={positionOpen}
          openEffects={() => openPanel('effects')} addOverlay={addOverlay}
          pickLayer={!editing && !editBlocked && canPickLayer ? () => showLayerPicker() : undefined}
          fit={!editing && !locked && !chosen?.rotation && issues.some(({ id }) => id === selectedId) ? () => previewFit(selectedId) : undefined}
          openPosition={() => {
            if (editBlocked) return;
            if (positionOpen) closePanel();
            else { setPreviousTool(tool); setTool('position'); }
          }} />}</div>
        <div className="stage" ref={stage} onPointerDown={(event) => {
          if (!editing && !editBlocked && event.target === event.currentTarget) choose(null);
        }}>
          <div className="stage-pad" style={{ '--canvas-w': `${design.width * scale}px`, '--canvas-h': `${design.height * scale}px` }}>
            {(isReel ? [page] : design.pages).map((item, index) => {
              const active = item.id === page.id;
              const number = (isReel ? pageIndex : index) + 1;
              return <section className="stage-page" key={item.id} ref={active ? pageFrame : null}>
                <div className="stage-page-heading">
                  {(isReel || design.pages.length > 1) && <span>{pageName} {number} ·</span>}
                  <input className="page-title" key={item.title ?? ''} defaultValue={item.title ?? ''} placeholder={`Add ${pageName.toLowerCase()} title`}
                    aria-label={active ? `${pageName} title` : `${pageName} ${number} title`} disabled={editBlocked || item.locked} maxLength={100}
                    onBlur={(event) => {
                      const title = event.currentTarget.value.trim();
                      event.currentTarget.value = title;
                      if (title !== (item.title ?? '')) editPage({ title }, item.id);
                    }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
                  {!isReel && pageActions(item, index)}
                </div>
                {item.hidden ? <div className="hidden-page" role="status"><EyeOff size={16} /> Hidden from downloads</div>
                  : active ? <div className={`artboard ${cropDraft ? 'cropping' : ''}`} role="region" tabIndex={-1} aria-label="Design canvas"
                  style={{ backgroundColor: page.background }} onContextMenu={(event) => {
                    if (editBlocked || editing || circling || event.ctrlKey) return;
                    const hits = pointerLayers(event, event.currentTarget);
                    if (hits.length < 2) return;
                    event.preventDefault();
                    showLayerPicker(hits);
                  }} onPointerDown={(event) => {
                    if (event.target === event.currentTarget && !editBlocked) {
                      if (editing) finishTextEditing(false);
                      choose(null);
                      event.currentTarget.focus({ preventScroll: true });
                    }
                  }}>
                  <canvas ref={canvas} aria-hidden="true" />
                  <div className="canvas-targets">
                    {activePage.elements.map((layer) => <div key={layer.id} data-layer-id={layer.id} className={`canvas-target ${layer.locked ? 'locked-target' : ''}`} role="button"
                      tabIndex={0} aria-label={layerName(layer)} aria-pressed={selectedIds.includes(layer.id)} onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); chooseLayer(layer, event.shiftKey); }
                      }}
                      style={itemBounds(layer)} onPointerDown={(event) => startDrag(event, layer, 'move')}
                      onDoubleClick={(event) => {
                        if (editBlocked || page.locked || layer.locked || layer.type === 'image') return;
                        event.stopPropagation(); choose(layer.id); startTextEditing(layer);
                      }} {...pointer} />)}
                  </div>
                  {motion?.guides?.x !== undefined && <div aria-hidden="true" className="snap-guide snap-vertical" style={{ left: motion.guides.x * scale }} />}
                  {motion?.guides?.y !== undefined && <div aria-hidden="true" className="snap-guide snap-horizontal" style={{ top: motion.guides.y * scale }} />}
                  {multiple && <div className="selection" style={itemBounds(selectionBounds)}>
                    {!motion && <div className="selection-actions" onPointerDown={(event) => event.stopPropagation()}>
                      <ToolButton label={sameGroup ? 'Ungroup layers' : 'Group layers'} disabled={locked} onClick={toggleGroup}>
                        {sameGroup ? <Ungroup size={14} /> : <Group size={14} />}
                      </ToolButton>
                      <ToolButton label={locked ? 'Unlock layers' : 'Lock layers'} onClick={() => changeSelection((item) => ({ ...item, locked: !locked }))}>
                        {locked ? <Lock size={14} /> : <Unlock size={14} />}
                      </ToolButton>
                      <ToolButton label="Duplicate layers" disabled={locked} onClick={duplicateSelected}><Copy size={14} /></ToolButton>
                      <ToolButton label="Delete layers" disabled={locked} onClick={removeSelected}><Trash2 size={14} /></ToolButton>
                    </div>}
                  </div>}
                  {selected && <div className={`selection ${cropDraft ? 'crop-selection' : ''}`} style={itemBounds(selected)}>
                    {cropDraft ? <div role="presentation" className="crop-drag" onPointerDown={(event) => startDrag(event, selected, 'crop')} {...pointer} />
                    : editing && selected.type !== 'image' ? <div className={`text-edit-wrap ${selected.type === 'shape' ? 'caption-edit' : ''}`} onPointerDown={(event) => event.stopPropagation()}>
                      <TextControl item={editingStyle} scale={scale} draft={textDraft} controls={textControls}
                        finish={finishTextEditing} reflectStyle={setEditingStyle} />
                    </div> : <>
                      {!locked && <>
                        {resizeHandles.filter(([, x]) => selected.type !== 'text' || x).map(([edge, x, y]) =>
                          <button key={edge} className={`selection-dot resize-handle handle-${edge}`} aria-label={`Resize layer from ${edge}`}
                            onPointerDown={(event) => startDrag(event, selected, 'resize', [x, y])} {...pointer} />)}
                        <button className="rotate-handle" aria-label="Rotate layer by dragging" onPointerDown={(event) => startDrag(event, selected, 'rotate')} {...pointer}><RotateCw size={13} /></button>
                      </>}
                    </>}
                  </div>}
                  {circling && tool === 'chat' && !page.locked && !page.hidden && <svg className="chat-lasso"
                    aria-hidden="true" viewBox={`0 0 ${design.width} ${design.height}`}
                    onPointerDown={(event) => {
                      if (event.button !== 0 || !event.isPrimary) return;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      loopPoints.current = [lassoPoint(event)];
                      setLoop(loopPoints.current);
                    }}
                    onPointerMove={(event) => {
                      if (!event.currentTarget.hasPointerCapture(event.pointerId) || !loopPoints.current.length) return;
                      const point = lassoPoint(event);
                      const prior = loopPoints.current.at(-1);
                      if (Math.hypot(point.x - prior.x, point.y - prior.y) * scale < 3) return;
                      loopPoints.current = [...loopPoints.current, point];
                      setLoop(loopPoints.current);
                    }}
                    onPointerUp={(event) => {
                      if (!event.currentTarget.hasPointerCapture(event.pointerId) || !loopPoints.current.length) return;
                      const ids = circledLayers([...loopPoints.current, lassoPoint(event)], page.elements);
                      setSelectedIds(ids);
                      if (!ids.length) setStatus('No unlocked layers in that loop. Click a layer or try circling again.');
                      setLoop([]);
                      loopPoints.current = [];
                      setCircling(false);
                    }}
                    onPointerCancel={() => { loopPoints.current = []; setLoop([]); }}>
                    <polyline points={loop.map(({ x, y }) => `${x},${y}`).join(' ')} vectorEffect="non-scaling-stroke" />
                  </svg>}
                  {selected && !page.locked && !cropDraft && !editing && !replaceId && !motion &&
                    <div className="selection-action-anchor" style={itemBounds(selectionBounds)}>
                      <div className="selection-actions" onPointerDown={(event) => event.stopPropagation()}>
                        <ToolButton label={selected.locked ? 'Unlock layer' : 'Lock layer'} onClick={() => editItem(selectedId, { locked: !selected.locked }, true)}>
                          {selected.locked ? <Lock size={14} /> : <Unlock size={14} />}
                        </ToolButton>
                        <ToolButton label="Duplicate layer" disabled={selected.locked} onClick={duplicateSelected}><Copy size={14} /></ToolButton>
                        <ToolButton label="Delete layer" disabled={selected.locked} onClick={removeSelected}><Trash2 size={14} /></ToolButton>
                      </div>
                    </div>}
                </div> : <button className="artboard artboard-preview" aria-label={`Edit page ${index + 1}`} disabled={editBlocked}
                  onClick={() => choosePage(item.id)}><Preview design={design} page={item} /></button>}
              </section>;
            })}
            {!isReel && <button className="add-page-line" disabled={editBlocked} onClick={() => addPage(false, design.pages.length - 1)}><Plus size={15} /> Add page</button>}
          </div>
        </div>
        {notes && <div className="page-notes"><label>Page notes<textarea key={page.id} defaultValue={page.notes ?? ''} readOnly={page.locked}
          onBlur={(event) => { if (event.currentTarget.value !== (page.notes ?? '')) editPage({ notes: event.currentTarget.value }); }} /></label></div>}
        {isReel && <section className="reel-timeline" aria-label="Reel slides">
          <div className="reel-timeline-tools">
            <button className="footer-text reel-play" disabled={editBlocked || !reelTimeline.frameCount}
              onClick={() => setDialog({ type: 'reel-preview' })}><Play size={15} /> Preview</button>
            <span>{(reelTimeline.frameCount / reelFps).toFixed(1)} s total</span>
            <label>Duration <input type="number" inputMode="decimal" aria-label="Slide duration in seconds" min={minSlideDuration} max={maxSlideDuration} step="0.1"
              key={`${page.id}:${slideDuration(page)}`} defaultValue={slideDuration(page)} disabled={page.locked || editBlocked}
              onBlur={(event) => {
                const next = slideDuration({ duration: event.currentTarget.valueAsNumber });
                if (!event.currentTarget.validity.valid || !event.currentTarget.value) {
                  event.currentTarget.value = slideDuration(page);
                  setStatus(`Enter a duration from ${minSlideDuration} to ${maxSlideDuration} seconds.`);
                } else if (next !== slideDuration(page)) editPage({ duration: next });
              }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} /> s</label>
            <label><span className="visually-hidden">Slide transition</span><select value={design.transition || 'cut'}
              disabled={editBlocked} onChange={(event) => commit({ ...design, transition: event.target.value })}>
              <option value="cut">Cut</option><option value="dissolve">Dissolve</option>
            </select></label>
            {pageActions(page, pageIndex)}
          </div>
          <div className="reel-strip">
            <div className="reel-slides" ref={reelStrip}>
              {design.pages.map((item, index) => <button key={item.id} className="reel-slide" aria-current={item.id === page.id ? 'page' : undefined}
                aria-label={`Slide ${index + 1}${item.title ? `: ${item.title}` : ''}${item.hidden ? ' (hidden)' : ''}`}
                disabled={editBlocked} onClick={() => choosePage(item.id)}>
                <Preview design={design} page={item} />
                <span>{item.hidden ? <EyeOff size={12} /> : slideDuration(item).toFixed(1) + ' s'}</span>
              </button>)}
            </div>
            <button className="reel-add" disabled={editBlocked} onClick={() => addPage(false, design.pages.length - 1)}><Plus size={17} /> Add slide</button>
            <button className="reel-add" disabled={editBlocked} onClick={() => setDialog({ type: 'reel-photos' })}><ImagePlus size={17} /> Add photos</button>
          </div>
        </section>}
        {!isReel && pageOverview && <div className="page-strip"><div className="pages">
          {design.pages.map((item, index) => <button key={item.id} className="page-thumbnail" aria-current={item.id === page.id ? 'page' : undefined}
            aria-label={item.title ? `Page ${index + 1}: ${item.title}` : `Page ${index + 1}`} title={item.title} disabled={editBlocked} onClick={() => choosePage(item.id)}>
            <Preview design={design} page={item} /><span>{index + 1}</span>
          </button>)}
        </div></div>}
        <footer className="editor-footer">
          {!isReel && <ToolButton label="Stacked paper preview" disabled={page.hidden} onClick={() => setDialog({ type: 'mockup' })}><Layers size={16} /></ToolButton>}
          <button className="footer-text notes-toggle" aria-pressed={notes} disabled={editBlocked} onClick={() => setNotes(!notes)}><StickyNote size={15} /> Notes</button>
          {issues.length > 0 && <button className="footer-text layout-warning" aria-pressed={tool === 'layout'} disabled={editBlocked}
            onClick={() => openPanel('layout')}>Layout issues ({issues.length})</button>}
          <div className="footer-right">
            <input className="zoom-slider" type="range" aria-label="Canvas zoom percentage" min="1" max="150"
              value={Math.round(scale * 100)} onChange={(event) => setZoom(event.target.valueAsNumber)} />
            <label className="zoom"><ZoomIn size={14} />
              <select aria-label="Zoom" value={zoom} onChange={(event) => setZoom(event.target.value === 'fit' ? 'fit' : Number(event.target.value))}>
                <option value="fit">Fit ({Math.round(baseScale * 100)}%)</option>
                {(zoom === 'fit' || zoomOptions.includes(zoom) ? zoomOptions : [...zoomOptions, zoom].sort((a, b) => a - b))
                  .map((item) => <option value={item} key={item}>{item}%</option>)}
              </select>
            </label>
            {!isReel && <button className="footer-text" aria-pressed={pageOverview} onClick={() => setPageOverview(!pageOverview)}>
              <LayoutGrid size={15} /> <span>Pages</span> {pageIndex + 1}/{design.pages.length}
            </button>}
            {document.fullscreenEnabled && <ToolButton label="Toggle fullscreen" onClick={() => {
              const operation = document.fullscreenElement ? document.exitFullscreen() : stage.current.closest('.editor').requestFullscreen();
              operation.catch(() => setStatus('Full screen is unavailable.'));
            }}><Maximize size={15} /></ToolButton>}
          </div>
        </footer>
      </div>
    </div>
    <input ref={fileInput} className="visually-hidden" type="file" tabIndex={-1} accept="image/png,image/jpeg,image/webp,image/gif" onChange={upload} />
    {status && <div className="toast" role="status">{status}</div>}
    {dialog?.type === 'layer-picker' && <Modal title="Choose a layer" close={() => setDialog(null)} className="layer-picker">
      <ul>{dialog.ids.map((id) => {
        const item = page.elements.find((layer) => layer.id === id);
        return item && <li key={id}><button className="outline" aria-pressed={selectedIds.includes(id)}
          onClick={() => { choose(id); setDialog(null); }}>
          {item.type === 'image' ? <Image size={18} /> : item.type === 'text' ? <Type size={18} /> : <Shapes size={18} />}
          <span>{layerName(item)}{item.section && <small>{item.section}</small>}</span>
          {item.locked && <Lock aria-label="Locked" size={14} />}
        </button></li>;
      })}</ul>
    </Modal>}
    {dialog?.type === 'fit' && <Modal title="Preview text fit" close={() => setDialog(null)} className="fit-modal">
      <p className="muted fit-summary">{layerName(dialog.fitted)} · {captionOf(dialog.fitted).size} px
        {dialog.fitted.y !== dialog.base.elements.find((item) => item.id === dialog.fitted.id)?.y && ' · Moved within its card'}</p>
      <Preview design={design} page={{ ...dialog.base, elements: dialog.base.elements.map((item) => item.id === dialog.fitted.id ? dialog.fitted : item) }} />
      <div className="modal-actions">
        <button className="outline" onClick={() => setDialog(null)}>Cancel</button>
        <button className="primary" disabled={page !== dialog.base} onClick={() => {
          editPage({ elements: page.elements.map((item) => item.id === dialog.fitted.id ? dialog.fitted : item) });
          setDialog(null);
        }}>Apply fit</button>
      </div>
    </Modal>}
    {dialog?.type === 'mockup' && <Modal title="Stacked paper preview" close={() => setDialog(null)} className="mockup-modal">
      <div className="mockup-scene"><div className="mockup-stack" style={{ aspectRatio: `${design.width} / ${design.height}` }}>
        <Preview design={design} page={page} />
      </div></div>
    </Modal>}
    {dialog?.type === 'reel-preview' && <ReelPreview design={design} timeline={reelTimeline} close={() => setDialog(null)} />}
    {dialog?.type === 'reel-photos' && <ReelPhotoImport design={design} close={() => setDialog(null)} add={(photos) => {
      const isBlankStarter = design.pages.length === 1 && !page.elements.length && page.background === '#ffffff' &&
        !page.title && !page.notes && !page.locked && !page.hidden && page.duration === undefined;
      commit({ ...design, pages: [...(isBlankStarter ? [] : design.pages), ...photos] });
      choosePage(photos[0].id);
      setDialog(null);
    }} />}
    {['share', 'export', 'completed'].includes(dialog?.type) && <Modal
      key={dialog.type} title={dialog.type === 'share' ? 'Share this design' : dialog.type === 'completed' ? 'Processing tasks' : 'Download'}
      className={`publish-panel ${dialog.type === 'share' ? '' : 'download-panel'}`}
      back={dialog.type === 'export' ? () => {
        if (exporting) return;
        if (dialog.back) setDialog({ type: dialog.back });
        else closePublish();
      } : undefined} close={closePublish}>
      {dialog.type === 'share' ? <>
        <p className="muted">This design is saved in your browser. Download a copy to share it.</p>
        <button className="publish-download" onClick={openDownload}><Download size={19} /> Download</button>
      </> : dialog.type === 'completed' ? <>
        <p role="status" className="download-completed"><strong>{dialog.result.filename}</strong><span>Completed</span></p>
        <a className="download-fallback" href={downloadUrl} download={dialog.result.filename}>Download again</a>
      </> : <>
        <label className="export-field">File type<select disabled={exporting || !hasExportContent} value={exportType} onChange={(event) => setExportType(event.target.value)}>
          {isReel && <option value="mp4">MP4 video (Suggested)</option>}
          <option value="jpg">JPG</option><option value="png">{isReel ? 'PNG' : 'PNG (Suggested)'}</option><option value="pdf">PDF</option>
        </select></label>
        {videoExport ? <p className="export-video-spec">{design.width} × {design.height} px · {reelFps} fps · {(reelTimeline.frameCount / reelFps).toFixed(1)} s<br />
          All {pagesForExport.length} visible {pagesForExport.length === 1 ? 'slide' : 'slides'} in timeline order</p> : exportType === 'pdf' ? <>
          <label className="export-field">PDF preset<select value={pdfPreset} disabled={exporting || !hasExportContent}
            onChange={(event) => setPdfPreset(event.target.value)}>
            <option value="digital">Digital</option><option value="print">Print (RGB)</option>
          </select></label>
          {printOptions && <fieldset className="export-settings" disabled={exporting || !hasExportContent}>
            <p>Trim size: {convertDimension(design.width, 'px', 'mm').toFixed(2)} × {convertDimension(design.height, 'px', 'mm').toFixed(2)} mm</p>
            <label>Bleed<select value={bleedMm} onChange={(event) => setBleedMm(Number(event.target.value))}>
              {[0, 2, 3, 5, 10].map((value) => <option key={value} value={value}>{value} mm</option>)}
            </select></label>
            <label className="export-checkbox"><input type="checkbox" checked={cropMarks} onChange={(event) => setCropMarks(event.target.checked)} /> Crop marks</label>
            {shortBleed && <p className="export-advisory">Some edge artwork stops inside the bleed area. Extend it past the trim edge if it should print to the edge.</p>}
          </fieldset>}
        </> : <fieldset className="export-settings" disabled={exporting || !hasExportContent}>
          <label>Size<select aria-label="Size" value={exportScale} onChange={(event) => setExportScale(Number(event.target.value))}>
            {[1, 2, 3].filter((value) => value <= maxExportScale).map((value) => <option key={value} value={value}>{value}×</option>)}
          </select></label>
          <p>{Math.round(design.width * exportScale)} × {Math.round(design.height * exportScale)} px</p>
          {exportType === 'png' ? <label className="export-checkbox"><input type="checkbox" checked={transparent} onChange={(event) => setTransparent(event.target.checked)} /> Transparent background</label>
            : <label>Quality <output>{quality}%</output><input type="range" min="10" max="100" value={quality} onChange={(event) => setQuality(Number(event.target.value))} /></label>}
        </fieldset>}
        {!videoExport && design.pages.length > 1 && <fieldset className="export-pages" disabled={exporting || !hasExportContent}>
          <legend>Select pages</legend>
          <select className="export-page-mode" aria-label="Page selection" value={pageMode} onChange={(event) => {
            const mode = event.target.value;
            if (mode === 'custom' && !customPageIds.length) setCustomPageIds(selectedPageIds);
            setPageMode(mode);
          }}>
            <option value="all">All pages</option>
            <option value="current" disabled={page.hidden}>This page ({pageIndex + 1})</option>
            <option value="custom">Custom</option>
          </select>
          {pageMode === 'custom' && <div className="export-page-list">{design.pages.map((item, index) => <label key={item.id}>
            <input type="checkbox" disabled={item.hidden} checked={selectedPageIds.includes(item.id)} onChange={(event) => {
              const checked = event.target.checked;
              setCustomPageIds((ids) => checked ? [...ids, item.id] : ids.filter((id) => id !== item.id));
            }} /> <span>{item.title ? `Page ${index + 1}: ${item.title}` : `Page ${index + 1}`}{item.hidden ? ' (hidden)' : ''}</span>
          </label>)}</div>}
        </fieldset>}
        {!hasExportContent && <p className="muted">{downloadablePages.length ? 'Your design is empty. Try adding some elements first before downloading it.' : 'Show a page before downloading it.'}</p>}
        {hasExportContent && !selectedPageIds.length && <p className="export-error">Choose at least one page.</p>}
        <div aria-live="polite">
          {checkingExport && !preflight && <p className="muted">Checking selected pages…</p>}
          {preflight?.layoutIssues > 0 && <p className="export-advisory">{preflight.layoutIssues} text layout {preflight.layoutIssues === 1 ? 'issue' : 'issues'} on selected pages.</p>}
          {preflight?.missing > 0 && <p className="export-advisory">Some images couldn’t load. Replace them before downloading.</p>}
          {preflight?.pdf?.raster > 0 && <p className="export-advisory">{preflight.pdf.raster} text {preflight.pdf.raster === 1 ? 'layer will' : 'layers will'} be exported as images due to unsupported characters or flipped text.</p>}
          {!!preflight?.pdf?.substitutions.length && <p className="export-advisory">The PDF uses substitute fonts for {preflight.pdf.substitutions.join(', ')}.</p>}
          {preflight?.incomplete && <p className="export-advisory">Some export checks couldn’t finish.</p>}
        </div>
        {exportError && <p className="export-error" role="alert">{exportError}</p>}
        <button className="primary wide" onClick={download} disabled={exporting || !hasExportContent || !selectedPageIds.length || !preflight || preflight.missing > 0}>
          <Download size={17} /> {exporting ? (videoExport ? `Encoding… ${exportProgress}%` : 'Preparing…') : 'Download'}
        </button>
        {exporting && videoExport && <button className="outline wide" onClick={() => exportRequest.current?.abort()}>Cancel export</button>}
      </>}
    </Modal>}
    {dialog?.type === 'template' && <Modal title="Replace this page?" close={() => setDialog(null)}><p className="muted">Apply “{dialog.template.title}” to the current page. You can undo this change.</p>
      <div className="modal-actions"><button className="outline" onClick={() => setDialog(null)}>Cancel</button><button className="primary" onClick={() => {
        editPage({ background: dialog.template.background, elements: dialog.elements }); choose(null); setDialog(null);
      }}>Apply template</button></div></Modal>}
  </div>;
}
