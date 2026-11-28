const statuses = ['Active', 'Suspended', 'Deferred', 'Graduated'];
const outcomes = ['accepted', 'expired', 'invalid', 'already_used', 'inactive', 'suspended'];

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function input(label, name, { type = 'text', value = '', choices, required = false } = {}) {
  const wrapper = node('label', label, type === 'checkbox' ? 'check' : '');
  const control = node(choices ? 'select' : 'input');
  control.name = name;
  control.setAttribute('aria-label', label);
  if (choices) {
    for (const choice of choices) control.add(new Option(choice.label ?? choice, choice.value ?? choice));
  } else {
    control.type = type;
  }
  if (type === 'checkbox') control.checked = Boolean(value);
  else if (type !== 'file') control.value = value;
  control.required = required;
  wrapper.append(control);
  return wrapper;
}
function button(label, click) {
  const item = node('button', label, click ? 'secondary' : '');
  if (click) {
    item.type = 'button';
    item.onclick = click;
  }
  return item;
}
function table(headers, rows) {
  const wrapper = node('div', '', 'table-wrap');
  const grid = node('table');
  const heading = grid.createTHead().insertRow();
  for (const title of headers) {
    const cell = node('th', title);
    cell.scope = 'col';
    heading.append(cell);
  }
  const body = grid.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) {
      const cell = row.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value ?? '—';
    }
  }
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = headers.length;
    cell.textContent = 'No matching records.';
  }
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-label', headers.join(', ') + ' table');
  wrapper.append(grid);
  return wrapper;
}
function fileData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function admin(content, api, errorText, notice) {
  const tabs = [...document.querySelectorAll('[data-tab]')];
  let section = 'overview', closed = false, generation = 0, currentPage = 1, filters = {};
  function submit(form, callback) {
    form.onsubmit = async event => {
      event.preventDefault();
      const control = event.submitter;
      control.disabled = true;
      notice('');
      try {
        await callback(Object.fromEntries(new FormData(form)));
      } catch (error) {
        if (!closed) notice(errorText(error));
      } finally {
        control.disabled = false;
      }
    };
  }

  function profileForm(record, onSaved) {
    const form = node('form', '', 'panel stack');
    const file = input('Photograph', 'photo', { type: 'file' });
    file.lastChild.accept = 'image/jpeg,image/png,image/webp';
    const yearInputs = ['Start year', 'End year'].map((label, index) => {
      const key = index === 0 ? 'validityStartYear' : 'validityEndYear';
      const item = input(label, key, { value: record?.[key] ?? '' });
      item.lastChild.inputMode = 'numeric';
      item.lastChild.pattern = '[1-9][0-9]{3}';
      item.lastChild.maxLength = 4;
      return item;
    });
    let target = record?.id;
    form.append(node('h2', record ? 'Edit student' : 'Add student'));
    if (record?.hasPhoto) {
      const photo = node('img', '', 'portrait');
      photo.alt = 'Current student photograph';
      photo.src = '/api/admin/students/' + target + '/photo';
      form.append(photo);
    }
    form.append(input('Student number', 'number', { value: record?.number, required: true }),
      input('Full name', 'name', { value: record?.name, required: true }),
      input('Programme or department', 'programme', { value: record?.programme, required: true }),
      input('Enrolment status', 'status', { value: record?.status ?? 'Active', choices: statuses }),
      input('Hall', 'hall', { value: record?.hall ?? '', choices: ['Opoku Ware', 'Atwima', 'Autonomy'] }),
      input('Campus', 'campus', { value: record ? record.campus ?? '' : 'Kumasi' }),
      input('Nationality', 'nationality', { value: record ? record.nationality ?? '' : 'Ghanaian' }),
      node('h3', 'Card validity'), ...yearInputs,
      node('p', 'Choose a hall and enter both validity years when available. Blank values stay unspecified. Card validity is separate from the 30-second QR code.', 'summary-detail'),
      file, button('Save student'));
    submit(form, async ({ photo, ...body }) => {
      if (photo.size > 2 * 1024 * 1024) throw Object.assign(new Error('Choose a photograph under 2 MB.'), { status: 400 });
      const saved = await api('/admin/students' + (target ? '/' + target : ''), { method: target ? 'PATCH' : 'POST', body });
      target ??= saved.id;
      if (photo.size) {
        try {
          await api('/admin/students/' + target + '/photo', { method: 'PUT', body: { image: await fileData(photo) } });
        } catch (error) {
          throw Object.assign(new Error('Student profile saved. Photograph could not be saved. ' + errorText(error)), { status: 400 });
        }
      }
      onSaved('Student profile saved.');
    });
    return form;
  }

  function importForm(onSaved) {
    const form = node('form', '', 'panel stack');
    const csv = input('Student CSV file', 'csv', { type: 'file', required: true });
    csv.lastChild.accept = '.csv,text/csv';
    const report = node('div');
    report.setAttribute('role', 'status');
    const template = node('a', 'Download CSV template');
    template.href = '/student-import.csv';
    template.download = 'student-import.csv';
    form.append(node('h2', 'Batch import'), template, csv, button('Import student records'), report);
    submit(form, async values => {
      if (values.csv.size > 256_000) throw Object.assign(new Error('Choose a CSV file under 256 KB.'), { status: 400 });
      const result = await api('/admin/import', { method: 'POST', body: { csv: await values.csv.text() } });
      form.reset();
      report.replaceChildren(node('p', result.imported + ' student records imported.'));
      if (result.errors.length) {
        report.append(table(['CSV line', 'Error'], result.errors.map(error => [error.row, error.error])));
      }
      onSaved();
    });
    return form;
  }

  function accountForm(record, initialStudent, onSaved) {
    const form = node('form', '', 'panel stack');
    const role = input('Role', 'role', { value: record?.role ?? (initialStudent ? 'student' : 'verifier'),
      choices: ['student', 'verifier', 'admin'] });
    const student = input('Linked student record ID', 'studentId', { value: record?.studentId ?? initialStudent?.id });
    const enabled = input('Account enabled', 'enabled', { type: 'checkbox', value: record?.enabled ?? true });
    function linkState() {
      student.hidden = role.lastChild.value !== 'student';
      student.lastChild.required = !student.hidden;
    }
    role.onchange = linkState;
    linkState();
    const password = input(record ? 'New password (optional)' : 'Initial password', 'password', { type: 'password', required: !record });
    password.lastChild.autocomplete = 'new-password';
    password.lastChild.minLength = 12;
    password.lastChild.maxLength = 128;
    form.append(node('h2', initialStudent ? 'Create login for ' + initialStudent.number : record ? 'Edit account' : 'Create account'),
      input('Username', 'username', { value: record?.username ?? initialStudent?.number.toLowerCase(), required: true }),
      role, student, password, enabled, button('Save account'));
    submit(form, async body => {
      body.enabled = enabled.lastChild.checked;
      await api('/admin/accounts' + (record ? '/' + record._id : ''), { method: record ? 'PATCH' : 'POST', body });
      form.reset();
      onSaved('Account saved. Any previous sessions for that account have ended.');
    });
    return form;
  }

  function logFilters() {
    return [
      input('From date (UTC)', 'from', { type: 'date', value: filters.from }),
      input('Through date (UTC)', 'to', { type: 'date', value: filters.to }),
      input('Checkpoint', 'checkpoint', { value: filters.checkpoint }),
      input('Verifier username', 'verifier', { value: filters.verifier }),
      input('Student number', 'number', { value: filters.number }),
      input('Outcome', 'outcome', { value: filters.outcome,
        choices: [{ value: '', label: 'All outcomes' }, ...outcomes.map(value => ({ value, label: value.replaceAll('_', ' ') }))] })
    ];
  }
  function outcomeLabel(value) {
    return node('span', value.replaceAll('_', ' '), 'outcome ' + (value === 'accepted' ? 'outcome-accepted' : 'outcome-denied'));
  }
  function logRows(records) {
    return records.map(record => [new Date(record.at).toISOString().replace('T', ' ').slice(0, 23),
      record.checkpoint, record.verifier, outcomeLabel(record.outcome), record.number]);
  }
  async function overview() {
    const revision = generation;
    const wrapper = node('div', '', 'stack overview');
    const status = node('div', '', 'dashboard-state');
    status.setAttribute('role', 'status');
    const cards = node('div', '', 'summary-grid');
    const metrics = [
      ['totalStudents', 'Total students', 'All student records'],
      ['activeStudents', 'Active students', 'Currently enrolled as Active'],
      ['verificationAttemptsToday', 'Verification attempts today', 'All scan outcomes'],
      ['acceptedScansToday', 'Accepted scans today', 'Successful verifications']
    ];
    for (const [, label, detail] of metrics) {
      const card = node('article', '', 'summary-card');
      card.append(node('h3', label), node('p', '\u2014', 'summary-number'), node('p', detail, 'summary-detail'));
      cards.append(card);
    }
    const actions = node('section', '', 'panel stack');
    const actionButtons = node('div', '', 'actions quick-actions');
    actionButtons.append(button('Add student', () => selectTab('students', 'add')),
      button('Import CSV', () => selectTab('students', 'import')), button('View logs', () => selectTab('logs')));
    actions.append(node('h3', 'Quick actions'), actionButtons);
    const recent = node('section', '', 'panel stack');
    const heading = node('div', '', 'section-heading');
    heading.append(node('h3', 'Latest verification attempts'), button('View all logs', () => selectTab('logs')));
    const attempts = node('div');
    const basis = node('p', '', 'time-basis');
    recent.append(heading, node('p', 'The six most recent attempts across all dates. Timestamps are in UTC.', 'summary-detail'), attempts);
    wrapper.append(basis, status, cards, actions, recent);
    content.replaceChildren(wrapper);
    async function load() {
      status.replaceChildren(node('p', 'Loading dashboard...'));
      wrapper.setAttribute('aria-busy', 'true');
      try {
        const data = await api('/admin/summary');
        if (closed || revision !== generation) return;
        metrics.forEach(([key], index) => { cards.children[index].querySelector('.summary-number').textContent = String(data[key]); });
        basis.textContent = 'Today: ' + data.day.date + ' (UTC, 00:00 inclusive to the next 00:00 exclusive). Student totals include all records.';
        attempts.replaceChildren(table(['Time (UTC)', 'Checkpoint', 'Verifier', 'Outcome', 'Student number'], logRows(data.latestAttempts)));
        if (!data.latestAttempts.length) attempts.querySelector('td').textContent = 'No verification attempts yet.';
        status.replaceChildren();
      } catch (error) {
        if (closed || revision !== generation) return;
        status.replaceChildren(node('p', errorText(error)), button('Retry dashboard', () => void load()));
        status.setAttribute('role', 'alert');
      } finally {
        if (!closed && revision === generation) wrapper.setAttribute('aria-busy', 'false');
      }
    }
    void load();
  }
  function selectTab(next, action) {
    section = next;
    currentPage = 1;
    filters = {};
    for (const item of tabs) {
      item.setAttribute('aria-pressed', String(item.dataset.tab === next));
      item.classList.toggle('secondary', item.dataset.tab !== next);
      if (item.dataset.tab === next) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    build(action);
  }
  function build(action) {
    ++generation;
    notice('');
    const titles = { overview: ['Overview', 'A clear view of your campus identity activity.'], students: ['Students', 'Manage student profiles, photographs and CSV imports.'], accounts: ['Accounts', 'Manage sign-in access for students and staff.'], logs: ['Verification logs', 'Review verification activity and filter by UTC date.'] };
    document.getElementById('admin-title').textContent = titles[section][0];
    document.getElementById('admin-description').textContent = titles[section][1];
    if (section === 'overview') { void overview(); return; }
    const search = node('form', '', 'filters');
    search.append(...(section === 'logs' ? logFilters() :
      [input(section === 'students' ? 'Search by name, number or programme' : 'Search by username', 'q')]),
    button(section === 'logs' ? 'Apply filters' : 'Search'));
    const list = node('div', '', 'stack');
    list.setAttribute('aria-live', 'polite');
    const toolbar = node('div', '', 'actions');
    const forms = node('div', '', 'forms');
    const editor = node('div');
    const importer = node('div');
    forms.append(editor, importer);
    if (section === 'students') {
      toolbar.append(button('Add student', () => edit(profileForm(null, saved))),
        button('Batch import', openImport));
    }
    if (section === 'accounts') toolbar.append(button('Create account', () => edit(accountForm(null, null, saved))));
    const panel = node('div', '', 'panel stack');
    panel.append(search, toolbar, list);
    const wrapper = node('div', '', 'stack');
    wrapper.append(panel, forms);
    content.replaceChildren(wrapper);

    function openImport() {
      importer.replaceChildren(importForm(() => void load()));
      importer.scrollIntoView({ block: 'nearest' });
      importer.querySelector('input')?.focus();
    }
    function edit(form) {
      editor.replaceChildren(form);
      editor.scrollIntoView();
      form.querySelector('input')?.focus();
    }
    function saved(message) {
      editor.replaceChildren();
      notice(message);
      void load();
    }
    async function load() {
      const revision = ++generation;
      const selected = section;
      list.replaceChildren(node('p', 'Loading records…'));
      const query = new URLSearchParams({ ...filters, page: currentPage });
      try {
        const data = await api('/admin/' + selected + '?' + query);
        if (closed || revision !== generation) return;
        list.replaceChildren();
        if (selected === 'students') {
          list.append(table(['Number', 'Name', 'Programme', 'Status', 'Actions'], data.items.map(record => {
            const actions = node('div', '', 'actions');
            actions.append(button('Edit', () => edit(profileForm(record, saved))),
              button('Create login', () => edit(accountForm(null, record, saved))));
            return [record.number, record.name, record.programme, record.status, actions];
          })));
        } else if (selected === 'accounts') {
          list.append(table(['Username', 'Role', 'State', 'Actions'], data.items.map(record =>
            [record.username, record.role, record.enabled ? 'Enabled' : 'Disabled',
              button('Edit', () => edit(accountForm(record, null, saved)))])));
        } else {
          const total = Object.values(data.totals).reduce((sum, count) => sum + count, 0);
          const overview = Object.entries(data.totals).map(([outcome, count]) => outcome.replaceAll('_', ' ') + ' ' + count);
          list.append(node('p', total + ' matching attempts' + (overview.length ? ' · ' + overview.join(' · ') : '')));
          list.append(table(['Time (UTC)', 'Checkpoint', 'Verifier', 'Outcome', 'Student number'], logRows(data.items)));
        }
        const navigation = node('div', '', 'actions');
        const previous = button('Previous', () => { currentPage--; void load(); });
        previous.disabled = currentPage <= 1;
        const next = button('Next', () => { currentPage++; void load(); });
        next.disabled = !data.more;
        navigation.append(previous, node('span', 'Page ' + currentPage), next);
        list.append(navigation);
      } catch (error) {
        if (!closed && revision === generation) list.replaceChildren(node('p', errorText(error)));
      }
    }
    submit(search, async values => {
      filters = Object.fromEntries(Object.entries(values).filter(([, value]) => value));
      currentPage = 1;
      await load();
    });
    void load();
    if (action === 'add') edit(profileForm(null, saved));
    if (action === 'import') openImport();
  }
  for (const item of tabs) item.onclick = () => selectTab(item.dataset.tab);
  selectTab('overview');
  return () => {
    closed = true;
    ++generation;
    for (const item of tabs) item.onclick = null;
    content.replaceChildren();
  };
}
