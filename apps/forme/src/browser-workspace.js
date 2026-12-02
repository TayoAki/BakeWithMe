const projectKey = 'forme.designs.v1';
const folderKey = 'forme.folders.v1';
const chatKey = 'forme.chats.v1';

function readList(key) {
  const value = JSON.parse(localStorage.getItem(key));
  if (value === null) return [];
  if (!Array.isArray(value)) throw new Error('The browser workspace could not be read.');
  return value;
}

export function readBrowserWorkspace({ strict = true } = {}) {
  function read(key) {
    try { return readList(key); }
    catch (error) {
      if (strict) throw error;
      return [];
    }
  }
  return { projects: read(projectKey), folders: read(folderKey), chats: read(chatKey) };
}

export function writeBrowserWorkspace({ projects, folders, chats }) {
  readBrowserWorkspace();
  localStorage.setItem(folderKey, JSON.stringify(folders));
  localStorage.setItem(projectKey, JSON.stringify(projects));
  if (chats) localStorage.setItem(chatKey, JSON.stringify(chats));
}

export function importWorkspace(current, source) {
  function addMissing(existing, additions) {
    const ids = new Set(existing.map(({ id }) => id));
    return [...existing, ...additions.filter(({ id }) => !ids.has(id))];
  }
  const projects = addMissing(current.projects, source.projects);
  const folders = addMissing(current.folders, source.folders);
  const chats = addMissing(current.chats ?? [], source.chats ?? []);
  return projects.length !== current.projects.length || folders.length !== current.folders.length || chats.length !== (current.chats?.length ?? 0)
    ? { projects, folders, ...(chats.length || current.chats ? { chats } : {}) } : current;
}

export function recoverWorkspace(current, lastSaved, browser, makeId) {
  const savedItems = new Set(lastSaved.projects);
  const savedIds = new Set(lastSaved.projects.map(({ id }) => id));
  const projects = current.projects.filter((item) => !savedItems.has(item));
  const localIds = new Set(browser.projects.map(({ id }) => id));
  const savedFolders = new Set(lastSaved.folders);
  const needed = new Set(projects.map(({ folderId }) => folderId));
  const folderIds = new Map(browser.folders.map(({ id, name }) => [id, name]));
  const remapped = new Map();
  const folders = current.folders.filter((folder) => needed.has(folder.id) || !savedFolders.has(folder)).map((folder) => {
    if (!folderIds.has(folder.id) || folderIds.get(folder.id) === folder.name) return folder;
    const id = makeId();
    remapped.set(folder.id, id);
    return { ...folder, id };
  });
  const projectIds = new Map();
  const recoveredProjects = projects.map((project) => {
    const id = (localIds.has(project.id) || savedIds.has(project.id)) ? makeId() : project.id;
    projectIds.set(project.id, id);
    return { ...project, id, folderId: remapped.get(project.folderId) ?? project.folderId };
  });
  const savedChats = new Set(lastSaved.chats ?? []);
  const chatIds = new Set([...(lastSaved.chats ?? []), ...(browser.chats ?? [])].map(({ id }) => id));
  const chats = (current.chats ?? []).filter((chat) => !savedChats.has(chat)).map((chat) => ({
    ...chat, id: chatIds.has(chat.id) ? makeId() : chat.id, turns: chat.turns.map((turn) => {
      const id = projectIds.get(turn.concept?.id);
      return id ? { ...turn, concept: { ...turn.concept, id } } : turn;
    }),
  }));
  return importWorkspace(browser, { folders, projects: recoveredProjects, chats });
}
