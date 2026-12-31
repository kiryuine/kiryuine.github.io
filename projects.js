import { groupTree } from './groups.js';

// Only these complete, dedicated directories can be managed. Never take a
// filesystem path from a form, route or the editable project titles.
const roots = new Map([['yougo', ['runport-simulator/', 'yougo/', 'butfit/']], ['sop', ['p/sop/']], ['tb1222', ['p/tb1222/']], ['55d', ['p/goldland/', 'p/55d/']]]);
const catalog = 'projects.json', config = '_config.yml';
const origin = 'https://kiryuine.github.io/';
const url = id => roots.get(id)[0];
function settings(entries) {
  const omit = [catalog];
  for (const [id, paths] of roots) if (entries[id]?.unpublished) omit.push(...paths.map(p => p.slice(0, -1)));
  return '# Managed by Projects. These paths stay in Git but are omitted from GitHub Pages.\nexclude: ' + JSON.stringify(omit) + '\n';
}

// Edit only the head metadata. Keep the original markup, scripts and slide data intact.
function metadata(html, esc) {
  const end = html.search(/<\/head\s*>/i);
  if (end < 0) return null;
  let head = html.slice(0, end);
  const doc = new DOMParser().parseFromString(head, 'text/html');
  const value = key => doc.querySelector('meta[name="' + key + '"],meta[property="' + key + '"]')?.content || '';
  function set(key, text) {
    const pattern = new RegExp('<meta\\s+[^>]*?\\b(?:name|property)=["\\x27]' + key + '["\\x27][^>]*>', 'gi');
    head = head.replace(pattern, '').trimEnd() + '\n';
    const attr = key.startsWith('og:') ? 'property' : 'name';
    if (text) head += '<meta ' + attr + '="' + key + '" content="' + esc(text) + '">\n';
  }
  return {
    description: value('description') || value('og:description'),
    image: value('og:image'),
    update(title, description, image) {
      const suffix = doc.title.endsWith(' · kiryuine') ? ' · kiryuine' : '';
      head = head.replace(/<title>[\s\S]*?<\/title>/i, () => '<title>' + esc(title + suffix) + '</title>');
      set('og:title', title);
      set('description', description);
      set('og:description', description);
      if (image !== undefined) {
        for (const key of ['og:image:width', 'og:image:height', 'og:image:alt']) set(key, '');
        set('og:image', image);
        set('twitter:card', image ? 'summary_large_image' : 'summary');
      }
      return head + html.slice(end);
    }
  };
}

export function projectManager({ el, main, state, postOptions, button, page, message, toast, ask,
  run, fail, on, read, commit, gql, REPO, SITE, siteFile, setSite, route, today, esc, shrink }) {
  const stale = () => fail('stale', 'The project changed. Reload and try again.');
  const staleConfig = () => fail('config', 'Check the Pages configuration before changing project visibility.');

  async function load(extra = []) {
    const { head, files } = await read([SITE, catalog, config, ...extra]);
    const site = JSON.parse(files[0].text), entries = JSON.parse(files[1].text);
    if (files[2]?.text !== settings(entries)) throw staleConfig();
    for (const id of Object.keys(entries)) {
      const d = site.docs[id];
      if (!roots.has(id) || (d && (d.link !== url(id) || entries[id].unpublished))) throw stale();
    }
    return { head, site, entries, files };
  }

  // Enumerate the exact revision used for the write, including legacy redirects.
  async function inventory(head, dirs) {
    const q = 'query($o:String!,$n:String!,$path:String!){repository(owner:$o,name:$n){object(expression:$path){... on Tree{entries{name type}}}}}';
    const files = [];
    async function visit(dir) {
      const data = await gql(q, { o: REPO.owner, n: REPO.name, path: head + ':' + dir.slice(0, -1) });
      const list = data.repository?.object?.entries;
      if (!list || list.length >= 1000) throw stale();
      const nested = [];
      for (const { type, name } of list) {
        if (!/^[\w.-]+$/.test(name) || name === '.' || name === '..') throw stale();
        if (type === 'tree') nested.push(dir + name + '/');
        else if (type === 'blob') files.push(dir + name);
        else throw stale();
      }
      await Promise.all(nested.map(visit));
    }
    await Promise.all(dirs.map(visit));
    return files.sort();
  }

  function prompt(title, fields, action, valid = () => true) {
    return new Promise(resolve => {
      const save = button(action, () => finish(true), 'btn pri');
      const dialog = el('dialog', { class: 'destination project-dialog', 'aria-label': title },
        el('p', {}, title), ...fields, el('div', { class: 'row' }, button('Cancel', () => finish(false)), save));
      function finish(ok) {
        removeEventListener('hashchange', cancel);
        dialog.close();
        dialog.remove();
        resolve(ok);
      }
      const cancel = () => finish(false);
      const validate = () => { save.disabled = !valid(); };
      dialog.addEventListener('cancel', e => { e.preventDefault(); cancel(); });
      dialog.addEventListener('input', validate);
      dialog.addEventListener('change', validate);
      addEventListener('hashchange', cancel);
      document.body.append(dialog);
      validate();
      dialog.showModal();
    });
  }

  async function edit(id, project, source, adds) {
    const meta = metadata(source, esc);
    if (!meta) throw fail('html', 'Unable to find the project page header.');
    const title = el('input', { type: 'text', value: project.title, maxLength: 120 });
    const desc = el('textarea', { value: meta.description, rows: 3, maxLength: 400 });
    const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
    const preview = el('img', { alt: 'Current share image', hidden: true });
    preview.onerror = () => { preview.hidden = true; };
    let removed = false, blob;
    if (meta.image.startsWith(origin)) { preview.src = '/' + meta.image.slice(origin.length); preview.hidden = false; }
    const remove = button('Remove image', () => {
      removed = true;
      preview.hidden = remove.hidden = true;
      file.value = '';
    }, 'link');
    remove.hidden = !meta.image;
    file.addEventListener('change', () => {
      if (!file.files[0]) return;
      URL.revokeObjectURL(blob);
      preview.src = blob = URL.createObjectURL(file.files[0]);
      preview.hidden = remove.hidden = false;
    });
    const field = (name, input) => el('label', { class: 'field' }, name, input);
    const ok = await prompt('Edit project', [field('Title', title), field('Description', desc),
      field('Share image', file), el('div', { class: 'project-image' }, preview, remove)], 'Save', () => !!title.value.trim());
    URL.revokeObjectURL(blob);
    if (!ok) return false;
    let image = removed ? '' : undefined;
    if (file.files[0]) {
      const data = await shrink(file.files[0]);
      if (!data.startsWith('data:image/jpeg;base64,')) throw fail('image', 'Choose a JPG, PNG or WebP image.');
      const path = url(id) + 'project-cover.jpg';
      adds.push({ path, b64: data.split(',')[1] });
      image = origin + path + '?v=' + Date.now();
    }
    project.title = title.value.trim();
    project.updated = today();
    adds.push({ path: url(id) + 'index.html', text: meta.update(project.title, desc.value.trim(), image) });
    return true;
  }

  let busy = false;
  async function change(id, action) {
    if (busy || !on()) return;
    const at = location.hash;
    const current = () => on() && location.hash === at;
    busy = true;
    try {
      await run(async () => {
        const { head, site, entries, files } = await load(action === 'Edit' ? [url(id) + 'index.html'] : []);
        const project = entries[id], listed = site.docs[id];
        if (!current()) return;
        if (!project || !actions(project, listed).includes(action)) throw stale();
        const adds = [], tree = groupTree(site.groups);
        let dels = [];
        function detach() {
          for (const group of site.groups) group.docs = group.docs.filter(k => k !== id);
          delete site.docs[id];
        }
        if (action === 'Edit') {
          if (!await edit(id, project, files[3].text, adds)) return;
          if (listed) Object.assign(listed, { title: project.title, updated: project.updated });
        } else if (action === 'Move' || action === 'List in category') {
          if (!tree.order.length) return toast('Create a category first.');
          const from = tree.order.find(g => g.docs.includes(id));
          const select = el('select', {}, el('option', { value: '' }, 'Choose a category'),
            ...tree.order.map(g => el('option', { value: g.id, selected: g === from }, tree.label(g))));
          if (!await prompt(project.title, [el('label', { class: 'field' }, 'Category', el('span', { class: 'category-select' }, select))],
            listed ? 'Move' : 'List', () => select.value && select.value !== from?.id)) return;
          const dest = tree.order.find(g => g.id === select.value);
          if (!dest) throw stale();
          detach();
          dest.docs.push(id);
          site.docs[id] = listed || { title: project.title, created: project.created,
            updated: project.updated || project.created.slice(0, 10), hidden: false, link: url(id) };
        } else if (action === 'Unlist') {
          if (!await ask('Remove “' + project.title + '” from the blog? Its links will still work.', action, 'Cancel')) return;
          detach();
        } else if (action === 'Unpublish') {
          if (!await ask('Unpublish “' + project.title + '” and all its pages? Links will stop working after deployment. Source files remain public on GitHub.', action, 'Cancel')) return;
          detach();
          project.unpublished = true;
        } else if (action === 'Publish') {
          if (!await ask('Restore public links to “' + project.title + '”? It will stay unlisted until you choose a category.', action, 'Cancel')) return;
          delete project.unpublished;
        } else if (action === 'Delete') {
          dels = await inventory(head, roots.get(id));
          if (!current() || !dels.length) return;
          const input = el('input', { type: 'text', autocomplete: 'off' });
          if (!await prompt('Delete “' + project.title + '”?', [
            el('p', { class: 'hint' }, 'This deletes all ' + dels.length + ' files in ' + roots.get(id).join(' and ') +
              '. You cannot undo this here. Git history will remain.'),
            el('label', { class: 'field' }, 'Type DELETE to confirm', input)
          ], 'Delete', () => input.value === 'DELETE')) return;
          detach();
          delete entries[id];
        }
        if (!current()) return;
        const updated = [siteFile(site), { path: catalog, text: JSON.stringify(entries, null, 1) + '\n' },
          { path: config, text: settings(entries) }];
        updated.forEach((f, i) => { if (files[i].text !== f.text) adds.push(f); });
        const section = main.firstElementChild;
        section.inert = true;
        try {
          await commit(action + ' project ' + id, adds, dels, head);
          if (on()) setSite(site);
          if (current()) await route();
          toast('Saved. Changes may take a few minutes to appear.');
        } finally { section.inert = false; }
      });
    } finally { busy = false; }
  }

  function actions(project, listed) {
    if (project.unpublished) return ['Edit', 'Publish', 'Delete'];
    return ['Edit', 'Copy link', ...(listed ? ['Move', 'Unlist'] : ['List in category']), 'Unpublish'];
  }

  async function copy(path) {
    const link = origin + path;
    try { await navigator.clipboard.writeText(link); toast('Link copied.'); }
    catch { await prompt('Copy link', [el('input', { type: 'text', value: link, readOnly: true, onfocus: e => e.target.select() })], 'Done'); }
  }

  function addOptions(item, id, project = {}) {
    if (!roots.has(id)) return;
    const doc = state.site.docs[id];
    const more = postOptions(...actions(project, doc).map(action =>
      button(action, () => action === 'Copy link' ? copy(url(id)) : change(id, action), action === 'Delete' ? 'danger' : '')));
    const summary = more.querySelector('summary');
    more.addEventListener('toggle', () => {
      if (!more.open) return;
      const panel = more.querySelector('.post-options');
      const box = summary.getBoundingClientRect();
      more.classList.toggle('above', innerHeight - box.bottom < panel.offsetHeight && box.top >= panel.offsetHeight);
    });
    summary.title = 'Project options';
    summary.setAttribute('aria-label', summary.title + ' · ' + (doc?.title || project.title));
    item.classList.add('project-row');
    item.append(more);
  }

  async function screen() {
    const at = location.hash;
    message('Loading…');
    const { site, entries, head } = await load();
    if (!on() || location.hash !== at) return;
    setSite(site);
    const section = page(el('h1', {}, 'Projects'));
    const tree = groupTree(site.groups);
    if (!Object.keys(entries).length) section.append(el('p', { class: 'note' }, 'No projects.'));
    for (const [id, project] of Object.entries(entries)) {
      const group = site.groups.find(g => g.docs.includes(id));
      const title = project.unpublished ? el('span', {}, project.title) : el('a', { href: url(id) }, project.title);
      const label = project.unpublished ? 'Unpublished' : group ? tree.label(group) : 'Unlisted';
      const info = el('div', { class: 'project-info' }, title, el('small', {}, label));
      const row = el('div', { class: 'project-row' }, info);
      addOptions(row, id, project);
      const entry = el('div', { class: 'project-entry' }, row);
      section.append(entry);
      if (id === 'yougo' && !project.unpublished) {
        const pages = el('details', { class: 'project-pages' }, el('summary', {}, 'Loading pages…'));
        entry.append(pages);
        run(async () => {
          const paths = (await inventory(head, [url(id)])).filter(p => p.endsWith('.html') && p !== url(id) + 'index.html');
          if (!entry.isConnected || !paths.length) return pages.remove();
          pages.firstElementChild.textContent = paths.length === 1 ? '1 page' : paths.length + ' pages';
          for (const path of paths) {
            const link = path.replace(/index\.html$/, '');
            const name = link.slice(url(id).length).replace(/(\.html|\/)$/, '');
            const b = button('Copy link', () => copy(link), 'mini');
            b.setAttribute('aria-label', 'Copy link · ' + name);
            pages.append(el('div', { class: 'project-row' }, el('a', { href: link }, name), b));
          }
        }).then(ok => { if (!ok) pages.remove(); });
      }
    }
  }
  return { screen, addOptions };
}
