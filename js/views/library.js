// Templates & recipes editor.
import { h, icon, modal, confirmBox, toast } from '../ui.js';
import { templates, recipes } from '../store.js';
import { BUILTIN_TEMPLATES, BUILTIN_RECIPES } from '../templates.js';
import { getSettings, setSettings } from '../settings.js';

export async function renderLibrary(root) {
  const tl = h('div', { class: 'list' }), rl = h('div', { class: 'list' });
  async function draw() {
    const ts = await templates.all(), rs = await recipes.all();
    const def = getSettings().defaultTemplate;
    tl.replaceChildren(...ts.map(t => h('div', { class: 'row' },
      h('span', { class: 'emoji' }, t.icon || '📄'),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, t.name, t.id === def ? h('span', { class: 'chip small' }, 'Default') : null), h('div', { class: 'row-sub' }, t.instructions)),
      h('button', { class: 'btn small ghost', onclick: () => editTemplate(t) }, 'Edit'))),
      h('button', { class: 'btn', onclick: () => editTemplate({}) }, icon('plus', 16), 'New template'));
    rl.replaceChildren(...rs.map(r => h('div', { class: 'row' },
      h('span', { class: 'emoji' }, r.icon || '✨'),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, r.name), h('div', { class: 'row-sub' }, r.prompt)),
      h('button', { class: 'btn small ghost', onclick: () => editRecipe(r) }, 'Edit'))),
      h('button', { class: 'btn', onclick: () => editRecipe({}) }, icon('plus', 16), 'New quick ask'));
  }
  async function editTemplate(t) {
    const name = h('input', { class: 'input', value: t.name || '', placeholder: 'Name, e.g. "VC partner meeting"' });
    const em = h('input', { class: 'input short', value: t.icon || '📄', 'aria-label': 'Emoji', maxLength: 4 });
    const ins = h('textarea', { class: 'input', rows: 5, placeholder: 'What kind of meeting is this and what should the notes focus on?' }); ins.value = t.instructions || '';
    const secs = h('textarea', { class: 'input', rows: 4, placeholder: 'One section heading per line' }); secs.value = (t.sections || []).join('\n');
    const isDef = h('input', { type: 'checkbox', checked: getSettings().defaultTemplate === t.id });
    const builtin = BUILTIN_TEMPLATES.find(b => b.id === t.id);
    const acts = [{ label: 'Cancel', value: null }];
    if (t.id) acts.push(builtin ? { label: 'Reset', value: 'reset' } : { label: 'Delete', danger: true, value: 'delete' });
    acts.push({ label: 'Save', primary: true, value: 'save' });
    const res = await modal(t.id ? 'Edit template' : 'New template', h('div', { class: 'stack' },
      h('div', { class: 'row-inputs' }, em, name), h('label', { class: 'label' }, 'Instructions'), ins, h('label', { class: 'label' }, 'Sections'), secs,
      h('label', { class: 'toggle' }, isDef, h('span', {}, 'Use as default for new notes'))), acts);
    if (res === 'save') {
      if (!name.value.trim()) { toast('Give it a name.'); return; }
      const saved = await templates.save({ ...t, name: name.value.trim(), icon: em.value || '📄', instructions: ins.value.trim(), sections: secs.value.split('\n').map(s => s.trim()).filter(Boolean) });
      if (isDef.checked) setSettings({ defaultTemplate: saved.id });
    } else if (res === 'delete' && await confirmBox('Delete template?', `"${t.name}" will be removed.`)) await templates.remove(t.id);
    else if (res === 'reset') await templates.save({ ...builtin, builtIn: true });
    draw();
  }
  async function editRecipe(r) {
    const name = h('input', { class: 'input', value: r.name || '', placeholder: 'Name, e.g. "LinkedIn note"' });
    const em = h('input', { class: 'input short', value: r.icon || '✨', 'aria-label': 'Emoji', maxLength: 4 });
    const p = h('textarea', { class: 'input', rows: 6, placeholder: 'What should Recap write from a meeting?' }); p.value = r.prompt || '';
    const builtin = BUILTIN_RECIPES.find(b => b.id === r.id);
    const acts = [{ label: 'Cancel', value: null }];
    if (r.id) acts.push(builtin ? { label: 'Reset', value: 'reset' } : { label: 'Delete', danger: true, value: 'delete' });
    acts.push({ label: 'Save', primary: true, value: 'save' });
    const res = await modal(r.id ? 'Edit quick ask' : 'New quick ask', h('div', { class: 'stack' }, h('div', { class: 'row-inputs' }, em, name), h('label', { class: 'label' }, 'Prompt'), p), acts);
    if (res === 'save') { if (!name.value.trim() || !p.value.trim()) { toast('Add a name and prompt.'); return; } await recipes.save({ ...r, name: name.value.trim(), icon: em.value || '✨', prompt: p.value.trim() }); }
    else if (res === 'delete' && await confirmBox('Delete quick ask?', `"${r.name}" will be removed.`)) await recipes.remove(r.id);
    else if (res === 'reset') await recipes.save({ ...builtin, builtIn: true });
    draw();
  }
  root.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('h1', {}, 'Templates')),
    h('p', { class: 'muted' }, 'Templates shape how your notes are written. Quick asks are one-tap prompts you can run on any note.'),
    h('div', { class: 'group-label' }, 'Note templates'), tl,
    h('div', { class: 'group-label' }, 'Quick asks'), rl));
  await draw();
  return {};
}
