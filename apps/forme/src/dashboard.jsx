import React, { useRef, useState } from 'react';
import { ArrowRight, Copy, Ellipsis, File, FolderOpen, FolderPlus, Grid2X2, House,
  Image, Instagram, LayoutGrid, List, Lock, Maximize, PanelTop, Plus, Presentation,
  RotateCcw, Search, Smartphone, Star, Trash2, Video, X } from 'lucide-react';
import { art, flyerFormats, formats, reelFormat, templates } from './design.js';
import { convertDimension, dimensionUnits, validDimensions } from './dimensions.js';
import { Brand, Modal, Preview } from './ui.jsx';

const icons = [Presentation, Instagram, Image, PanelTop, Smartphone, Maximize, Video];
const navigation = [
  { id: 'home', title: 'Home', Icon: House },
  { id: 'projects', title: 'Projects', Icon: FolderOpen },
  { id: 'templates', title: 'Templates', Icon: LayoutGrid },
];
const popular = [
  { name: 'US Letter, Portrait', w: 8.5, h: 11, unit: 'in' },
  { name: 'A4, Landscape', w: 29.7, h: 21, unit: 'cm' },
  { name: 'A4, Portrait', w: 21, h: 29.7, unit: 'cm' },
  { name: 'A3, Landscape', w: 42, h: 29.7, unit: 'cm' },
  { name: 'A3, Portrait', w: 29.7, h: 42, unit: 'cm' },
];
const themes = ['Business', 'Video', 'Social media', 'Education'];
const templateStyles = { desert: 'Photography', northline: 'Minimalist', 'good-energy': 'Bold', sunday: 'Minimalist', squeeze: 'Photography', 'off-grid': 'Bold' };
const quickCreate = [
  { label: 'Templates', Icon: LayoutGrid, color: 'violet', destination: 'templates' },
  { label: 'Business Card', Icon: PanelTop, color: 'violet', width: 1050, height: 600 },
  { ...formats[0], label: 'Presentation', Icon: Presentation, color: 'orange' },
  { ...formats[1], label: 'Social media', Icon: Instagram, format: 'Social post' },
  { ...reelFormat, Icon: Video, destination: 'reel' },
  { ...flyerFormats[0], label: 'Print', Icon: Image, format: 'Flyer (US)' },
  { label: 'Document', Icon: File, color: 'mint', width: 816, height: 1056 },
  { ...formats[2], Icon: Image },
  { ...formats[4], Icon: Smartphone },
  { ...formats[5], Icon: Maximize },
];
const discovery = [
  ['Flyer', 'Flyer', 'coast', '#e8ddfa'], ['Business Card', 'Business', 'interior', '#ffe1d4'],
  ['Presentation', 'Presentation', 'interior', '#ffead8'], ['Poster', 'Poster', 'desert', '#e9e0fa'],
  ['Instagram Post', 'Social media', 'citrus', '#fbdee9'], ['Story', 'Story', 'coast', '#dddafa'],
  ['Landscape flyer', 'Flyer', 'coast', '#e7d9ff'], ['Bold flyers', 'Flyer', 'citrus', '#e6dbf8'],
  ['Photo templates', 'Photography', 'hero', '#ebe4fa'], ['Minimalist', 'Minimalist', 'interior', '#dfeaf8'],
];
const projectTabs = ['All projects', 'Recents', 'Your projects', 'Starred', 'Trash'];

function TemplatePreview({ template, close, start, select }) {
  const [view, setView] = useState(0);
  const slides = template.pages;
  const related = templates.filter((item) => item.id !== template.id)
    .sort((a, b) => Number(b.format === template.format) - Number(a.format === template.format)).slice(0, 4);
  return <Modal title={template.title} close={close} className="template-preview">
    <div className="preview-layout">
      <div className="preview-gallery">
        <div className={'template-art template-art-view-' + (slides ? 0 : view)} style={{ '--template-mat': template.mat }}>
          <Preview design={template} page={slides?.[view]} />
        </div>
        <div className="preview-thumbnails" aria-label="Template views">
          {(slides ? slides.map(({ title }, index) => `Slide ${index + 1}: ${title}`) : ['Artwork', 'Close-up', 'Mounted view']).map((label, index) =>
            <button key={label} aria-label={label} aria-pressed={index === view} onClick={() => setView(index)}>
              <span className={'template-art template-art-view-' + (slides ? 0 : index)} style={{ '--template-mat': template.mat }}>
                <Preview design={template} page={slides?.[index]} />
              </span>
            </button>)}
        </div>
      </div>
      <div className="template-details">
        <h3>{template.title}</h3>
        <p>{template.format} · {template.width} × {template.height} px{slides && ` · ${slides.length} slides`}</p>
        <p className="template-creator"><Brand /> <span>Forme Studio</span></p>
        <button className="primary" aria-label="Customize this template" onClick={() => start(template)}>{template.cta ?? 'Customize this template'} <ArrowRight size={16} /></button>
        <button className="outline" onClick={() => start({ width: template.width, height: template.height, format: template.format })}>Start blank at this size</button>
      </div>
    </div>
    <h3>More like this</h3><div className="design-grid">{related.map((item) =>
      <DesignCard key={item.id} design={item} onOpen={() => select(item)} />)}</div>
  </Modal>;
}

function CreateDialog({ initialCustom, close, create }) {
  const [section, setSection] = useState(initialCustom ? 'Custom size' : 'For you');
  const [fields, setFields] = useState({ width: '', height: '' });
  const [unit, setUnit] = useState('px');
  const [ratio, setRatio] = useState(null);
  const pixelSize = (value) => value === '' ? '' : unit === 'px' ? Math.round(Number(value)) : convertDimension(value, unit);
  const width = pixelSize(fields.width);
  const height = pixelSize(fields.height);
  const valid = validDimensions(width, height);
  const custom = section === 'Custom size';
  const choices = formats.filter(({ label, width }) => width && (section === 'For you' || label === section));

  function edit(key, other, value) {
    setFields((previous) => ({
      ...previous, [key]: value,
      ...(ratio && value && Number(value) > 0 ? {
        [other]: Number((Number(value) * (key === 'width' ? 1 / ratio : ratio)).toFixed(6)),
      } : {}),
    }));
  }

  return <Modal title="Create a design" className="create-dialog" close={close}>
    <div className="create-layout">
      <nav aria-label="Design categories">{['For you', ...formats.map(({ label }) => label)].map((label, index) => {
        const Icon = icons[index - 1] ?? Star;
        return <button key={label} aria-pressed={section === label} onClick={() => setSection(label)}><Icon size={16} />{label}</button>;
      })}</nav>
      <div>
        <h3>{section}</h3>
        {custom ? <>
          <form className="size-fields" onSubmit={(event) => {
            event.preventDefault();
            if (valid) create({ width, height, label: 'Custom design' });
          }}>
            <label>Width<input type="number" step="any" value={fields.width} onChange={(event) => edit('width', 'height', event.target.value)} /></label>
            <label>Height<input type="number" step="any" value={fields.height} onChange={(event) => edit('height', 'width', event.target.value)} /></label>
            <label>Units<select value={unit} onChange={(event) => {
              const next = event.target.value;
              setFields({ width: convertDimension(fields.width, unit, next), height: convertDimension(fields.height, unit, next) });
              setUnit(next);
            }}>{dimensionUnits.map((item) => <option key={item}>{item}</option>)}</select></label>
            <button type="button" className="icon-button" aria-label="Lock aspect ratio" aria-pressed={!!ratio} disabled={!ratio && !valid}
              onClick={() => setRatio(ratio ? null : width / height)}><Lock size={16} /></button>
            <button className="primary" disabled={!valid}>Create new design</button>
          </form>
          {fields.width !== '' && fields.height !== '' && !valid &&
            <p className="size-error" role="alert">Dimensions must be at least 40px and no more than 8,000px.</p>}
          <h4>Popular layouts</h4>
          <div className="create-presets">{popular.map(({ name, w, h, unit: presetUnit }) =>
            <button key={name} onClick={() => { setFields({ width: w, height: h }); setUnit(presetUnit); setRatio(null); }}>
              <span><File size={42} strokeWidth={1.2} /></span><strong>Document ({name})</strong><small>{w} × {h} {presetUnit}</small>
            </button>)}</div>
        </> : <div className="create-presets">{choices.map((format) => {
          const Icon = icons[formats.indexOf(format)];
          return <button key={format.label} onClick={() => create(format)}>
            <span><Icon size={42} strokeWidth={1.2} /></span><strong>{format.label}</strong><small>{format.width} × {format.height} px</small>
          </button>;
        })}</div>}
      </div>
    </div>
  </Modal>;
}

function DesignCard({ design, onOpen, actions }) {
  const [menu, setMenu] = useState(false);
  const project = Number.isFinite(design.updated);
  const elapsed = Math.max(0, Math.floor((Date.now() - design.updated) / 86400000));
  return <article className="design-card">
    <button className="design-open" onClick={onOpen} aria-label={`${project ? 'Open' : 'Preview'} ${design.title}`} disabled={!onOpen}>
      <span className="thumbnail" style={{ backgroundColor: design.mat ?? '#f3f1f6' }}><Preview design={design} /></span>
      <span className="design-card-info"><strong>{design.title}</strong><small>{design.format || 'Design'}{project && ` · ${elapsed ? `${elapsed}d ago` : 'Today'}`}</small></span>
    </button>
    {actions && <div className="card-actions">
      <button className="icon-button" aria-label={`Actions for ${design.title}`} aria-expanded={menu} onClick={() => setMenu(!menu)}><Ellipsis size={19} /></button>
      {menu && <div className="card-menu">{actions.map(({ label, Icon, run }) =>
        <button key={label} onClick={() => { setMenu(false); run(); }}><Icon size={16} />{label}</button>)}</div>}
    </div>}
  </article>;
}

function SearchBox({ value, setValue, placeholder, submit, suggestions = [] }) {
  const [focused, setFocused] = useState(false);
  return <form className="workspace-search" onSubmit={(event) => {
    event.preventDefault(); setFocused(false); submit(value);
  }} onFocus={() => setFocused(true)} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
  }}>
    <button type="submit" aria-label="Submit search"><Search size={20} /></button>
    <input type="search" placeholder={placeholder} aria-label={placeholder} value={value}
      onChange={(event) => { setValue(event.target.value); setFocused(true); }}
      onKeyDown={(event) => { if (event.key === 'Escape') setFocused(false); }} />
    {value && <button type="button" aria-label="Clear search" onClick={() => { setValue(''); submit(''); }}><X size={17} /></button>}
    {focused && value.trim() && suggestions.length > 0 && <div className="search-suggestions">
      {suggestions.map((suggestion) => <button type="button" key={suggestion} onClick={() => {
        setValue(suggestion); submit(suggestion); setFocused(false);
      }}><Search size={16} />{suggestion}</button>)}
    </div>}
  </form>;
}

export function Dashboard({ projects, folders, createFolder, create, openDesign, duplicate, update, openReference }) {
  const dashboard = useRef(null);
  const [view, setView] = useState('home');
  const [projectView, setProjectView] = useState('All projects');
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [category, setCategory] = useState('');
  const [format, setFormat] = useState('');
  const [style, setStyle] = useState('');
  const [list, setList] = useState(false);
  const [sort, setSort] = useState('recent');
  const [preview, setPreview] = useState(null);
  const [createDialog, setCreateDialog] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [folderId, setFolderId] = useState(null);
  const [folderDialog, setFolderDialog] = useState(false);
  const [moveDesign, setMoveDesign] = useState(null);
  const activeProjects = projects.filter((item) => !item.trashed);
  const projectMode = view === 'projects';
  const folder = projectMode && folders.find((item) => item.id === folderId);

  function navigate(next) {
    setView(next);
    setCategory('');
    setFormat('');
    setStyle('');
    setQuery('');
    setSubmitted('');
    setFolderId(null);
    if (next === 'projects') setProjectView('All projects');
    dashboard.current?.scrollTo(0, 0);
  }

  function start(source) {
    setCreateDialog(null);
    setPreview(null);
    create(source, folder?.id);
  }

  function selectProjectSection(value) {
    setFolderId(null);
    setProjectView(value);
  }

  function searchTemplates(value) {
    if (view !== 'templates') navigate('templates');
    setCategory('');
    setFormat('');
    setStyle(value === 'Photography' || value === 'Minimalist' ? value : '');
    setQuery(value);
    setSubmitted(value);
  }

  function quickAction(item) {
    if (item.destination === 'templates') navigate('templates');
    else if (item.destination === 'reel') searchTemplates(reelFormat.label);
    else if (!item.width) setCreateDialog('custom');
    else start(item);
  }

  const words = submitted.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = (item) => words.every((word) => `${item.title} ${item.category ?? ''} ${item.format ?? ''}`.toLowerCase().includes(word));
  const results = templates.filter((item) => (submitted === style || matches(item)) && (!category || item.category === category) &&
    (!format || item.format === format) && (!style || (item.style ?? templateStyles[item.id]) === style));
  const projectNames = [...activeProjects.map((item) => item.title), ...folders.map((item) => item.name)];
  const templateNames = [...formats.filter((item) => item.width).map((item) => item.label), ...templates.map((item) => item.title)];
  const suggestions = [...new Set(projectMode ? projectNames : view === 'home' ? [...templateNames, ...projectNames] : templateNames)]
    .filter((label) => label.toLowerCase().includes(query.toLowerCase().trim())).slice(0, 5);
  const visibleProjects = projects.filter((item) => (
    projectView === 'Trash' ? item.trashed : !item.trashed && (projectView !== 'Starred' || item.starred)
  ) && (!folder || item.folderId === folder.id) && matches(item) && (!format || item.format === format)).sort((a, b) =>
    sort === 'name' ? a.title.localeCompare(b.title) : (b.updated ?? 0) - (a.updated ?? 0));
  const flyerSearch = !format && words.includes('flyer');
  const blankFormats = (flyerSearch ? flyerFormats : formats).filter((item) => item.width && (!format || format === item.label)
    && (!words.length || words.some((word) => item.label.toLowerCase().includes(word))));

  function projectCard(item) {
    const actions = item.trashed ? [{ label: 'Restore', Icon: RotateCcw, run: () => update(item.id, { trashed: false }) }] : [
      { label: item.starred ? 'Unstar' : 'Star', Icon: Star, run: () => update(item.id, { starred: !item.starred }) },
      { label: 'Make a copy', Icon: Copy, run: () => duplicate(item) },
      ...((folders.length || item.folderId) ? [{ label: 'Move to folder', Icon: FolderOpen, run: () => setMoveDesign(item) }] : []),
      { label: 'Move to Trash', Icon: Trash2, run: () => setDeleting(item) },
    ];
    return <DesignCard key={item.id} design={item} onOpen={item.trashed ? undefined : () => openDesign(item)} actions={actions} />;
  }

  return <div className="dashboard" ref={dashboard}>
    <nav className="workspace-sections" aria-label="Design library">
      {navigation.map(({ id, title, Icon }) =>
        <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => {
          navigate(id);
          if (!projectMode && id !== 'projects' && id !== view) {
            setQuery(query);
            if (id === 'templates') setSubmitted(query.trim());
          }
        }}>
          <Icon size={16} />{title}
        </button>)}
      <button className="primary workspace-create" aria-label="Create a design" onClick={() => setCreateDialog('formats')}><Plus size={16} />Create</button>
    </nav>
    <main className="dashboard-main">
      <header className={`workspace-hero ${projectMode ? 'projects-hero' : ''}`}>
        <h1>{projectMode ? (folder?.name ?? projectView) : <>What will you <em>Forme</em> today?</>}</h1>
        <SearchBox value={query} setValue={setQuery} submit={(value) => setSubmitted(value.trim())} suggestions={suggestions}
          placeholder={projectMode ? 'Search designs and folders' : view === 'templates' ? 'Search millions of templates' : 'Search anything'} />
        {view === 'home' && !submitted && <button className="outline home-design-chat" onClick={openReference}>Design with chat</button>}
        {projectMode ? <div className="workspace-filters">
          <select aria-label="Project section" value={projectView} onChange={(event) => selectProjectSection(event.target.value)}>
            {projectTabs.map((label) => <option key={label}>{label}</option>)}
          </select>
          <select aria-label="Filter by type" value={format} onChange={(event) => setFormat(event.target.value)}><option value="">Type</option>{[...new Set(projects.map((item) => item.format).filter(Boolean))].map((label) => <option key={label}>{label}</option>)}</select>
          <select aria-label="Sort projects" value={sort} onChange={(event) => setSort(event.target.value)}><option value="recent">Date modified</option><option value="name">Name</option></select>
        </div> : view === 'templates' && !submitted ? <div className="workspace-filters template-themes">
          {themes.map((theme) => <button key={theme} onClick={() => searchTemplates(theme)}><span aria-hidden="true" />{theme}</button>)}
        </div> : submitted && <div className="workspace-filters">
          <select aria-label="Category" value={category} onChange={(event) => setCategory(event.target.value)}><option value="">Category</option>{[...new Set(templates.map((item) => item.category))].map((label) => <option key={label}>{label}</option>)}</select>
          {view === 'templates' ? <>
            <select aria-label="Style" value={style} onChange={(event) => setStyle(event.target.value)}><option value="">Style</option>
              {[...new Set(Object.values(templateStyles))].map((label) => <option key={label}>{label}</option>)}
            </select>
            <select aria-label="Language"><option>Language</option><option>English</option></select>
          </> : <select aria-label="Format" value={format} onChange={(event) => setFormat(event.target.value)}><option value="">Format</option>{formats.filter((item) => item.width).map(({ label }) => <option key={label}>{label}</option>)}</select>}
        </div>}
      </header>

      {projectMode ? <section className="workspace-section">
        {folder && <nav className="folder-breadcrumb" aria-label="Folder breadcrumb">
          <button className="outline" onClick={() => setFolderId(null)}>All projects</button><span>{folder.name}</span>
        </nav>}
        {!folder && ['All projects', 'Your projects'].includes(projectView) && <section className="project-folders">
          <header className="workspace-section-heading"><h2>Folders</h2>
            <button className="outline" onClick={() => setFolderDialog(true)}><FolderPlus size={16} /> New folder</button></header>
          {folders.length > 0 && <div className="folder-grid">{folders.filter((item) => matches({ title: item.name })).map((item) =>
            <button className="outline" key={item.id} onClick={() => { setFolderId(item.id); setFormat(''); setQuery(''); setSubmitted(''); }}>
              <FolderOpen size={19} /> {item.name}
            </button>)}</div>}
        </section>}
        <header className="workspace-section-heading"><h2>{folder ? 'Designs' : projectView === 'All projects' ? 'Recents' : projectView}</h2>
          <button className="icon-button project-view-toggle" aria-label={list ? 'Grid view' : 'List view'} onClick={() => setList(!list)}>{list ? <Grid2X2 size={20} /> : <List size={20} />}</button>
        </header>
        {visibleProjects.length ? <div className={`design-grid project-grid ${list ? 'project-list' : ''}`}>{visibleProjects.map(projectCard)}</div>
          : <div className="empty-state"><FolderOpen size={29} /><h3>{submitted ? 'No matching designs' : projectView === 'Trash' ? 'Trash is empty' : 'No designs yet'}</h3>
            {!submitted && projectView === 'All projects' && <button className="primary" onClick={() => setCreateDialog('formats')}>Create a design</button>}</div>}
      </section> : <>
        {view === 'home' && !submitted && <section className="workspace-section quick-create">
          <h2>Choose how to start</h2>
          <div className="format-row">{quickCreate.map(({ Icon, ...item }) =>
            <button className="format-tile" key={item.label} onClick={() => quickAction(item)}>
              <span className={`format-icon ${item.color}`}><Icon size={23} /></span><strong>{item.label}</strong>
            </button>)}</div>
        </section>}
        {view === 'templates' && !submitted && <section className="workspace-section">
          <header className="workspace-section-heading"><h2>Explore templates</h2></header>
          <div className="illustrated-categories">{discovery.map(([label, query, image, color]) =>
            <button key={label} onClick={() => searchTemplates(query)} style={{ backgroundColor: color }}>
              <strong>{label}</strong><img src={art(image)} alt="" />
            </button>)}</div>
        </section>}
        {submitted && blankFormats.length > 0 && <section className="workspace-section format-section">
          <header className="workspace-section-heading"><h2>{submitted ? 'Start from blank' : view === 'templates' ? 'Explore templates' : 'Choose how to start'}</h2></header>
          <div className="format-row">{blankFormats.map((item) => {
            const Icon = icons[formats.indexOf(item)] ?? PanelTop;
            return <button className="format-tile" key={item.label} onClick={() => {
              if (!item.width) setCreateDialog('custom');
              else if (view === 'templates' && !submitted) { setQuery(item.label); setSubmitted(item.label); }
              else start(item);
            }}><span className={`format-icon ${item.color}`}><Icon size={23} /></span><strong>{item.label}</strong></button>;
          })}</div>
        </section>}
        {view === 'home' && activeProjects.some(matches) && <section className="workspace-section home-recents">
          <header className="workspace-section-heading"><h2>{submitted ? 'Your designs' : 'Continue designing'}</h2><button onClick={() => navigate('projects')}>See all</button></header>
          <div className="design-grid">{activeProjects.filter(matches).slice(0, 6).map(projectCard)}</div>
        </section>}
        {view === 'templates' && !submitted && ['Featured flyers', 'Social media templates'].map((heading, index) =>
          <section className="workspace-section curated-templates" key={heading}>
            <header className="workspace-section-heading"><h2>{heading}</h2>
              <button onClick={() => searchTemplates(index ? 'Social media' : 'Flyer')}>See all</button>
            </header>
            <div className="design-grid">{templates.filter((item) => index ? item.category === 'Social media' : item.format === 'Flyer').map((item) =>
              <DesignCard key={item.id} design={item} onOpen={() => setPreview(item)} />)}</div>
          </section>)}
        {(view === 'home' || submitted) && <section className="workspace-section">
          <header className="workspace-section-heading"><h2>{submitted ? 'More templates for you' : view === 'home' ? 'Explore templates' : 'Templates for you'}</h2>
            {view === 'home' && <button onClick={() => navigate('templates')}>See all</button>}</header>
          {results.length ? <div className={`design-grid ${flyerSearch ? 'flyer-results' : ''}`}>{results.map((item) => <DesignCard key={item.id} design={item} onOpen={() => setPreview(item)} />)}</div>
            : <div className="empty-state"><Search size={27} /><h3>No matching templates</h3>
              <button className="outline" onClick={() => { setCategory(''); setFormat(''); setStyle(''); setQuery(''); setSubmitted(''); }}>Clear filters</button></div>}
        </section>}
      </>}
    </main>
    {preview && <TemplatePreview key={preview.id} template={preview} close={() => setPreview(null)} start={start} select={setPreview} />}
    {createDialog && <CreateDialog initialCustom={createDialog === 'custom'} close={() => setCreateDialog(null)} create={start} />}
    {folderDialog && <Modal title="Create a folder" close={() => setFolderDialog(false)}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get('name').trim();
        if (!name) return;
        setFolderId(createFolder(name));
        setQuery('');
        setSubmitted('');
        setFormat('');
        setFolderDialog(false);
      }}>
        <label className="export-field">Folder name<input className="outline" name="name" maxLength={100} required autoFocus /></label>
        <div className="modal-actions"><button type="button" className="outline" onClick={() => setFolderDialog(false)}>Cancel</button>
          <button className="primary">Create folder</button></div>
      </form>
    </Modal>}
    {moveDesign && <Modal title="Move to folder" close={() => setMoveDesign(null)}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const folderId = new FormData(event.currentTarget).get('folder');
        update(moveDesign.id, { folderId: folderId || null });
        setMoveDesign(null);
      }}>
        <label className="export-field">Destination<select name="folder" defaultValue={moveDesign.folderId ?? ''}>
          <option value="">All projects</option>{folders.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <div className="modal-actions"><button type="button" className="outline" onClick={() => setMoveDesign(null)}>Cancel</button>
          <button className="primary">Move design</button></div>
      </form>
    </Modal>}
    {deleting && <Modal title="Move design to Trash?" close={() => setDeleting(null)}>
      <p className="muted">You can restore “{deleting.title}” from Trash.</p>
      <div className="modal-actions"><button className="outline" onClick={() => setDeleting(null)}>Cancel</button>
        <button className="danger" onClick={() => { update(deleting.id, { trashed: true }); setDeleting(null); }}>Move to Trash</button></div>
    </Modal>}
  </div>;
}
