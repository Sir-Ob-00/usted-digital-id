export const $ = id => document.getElementById(id);
export function notice(message) {
  $('message').textContent = message;
  $('message').hidden = !message;
}
export function identity(element, student, photoUrl) {
  element.replaceChildren();
  if (student.hasPhoto && photoUrl) {
    const photo = document.createElement('img');
    photo.className = 'portrait';
    photo.alt = 'Student photograph';
    photo.addEventListener('error', () => {
      const missing = document.createElement('p');
      missing.textContent = 'Photo unavailable';
      photo.replaceWith(missing);
    });
    photo.src = photoUrl;
    element.append(photo);
  } else {
    const missing = document.createElement('p');
    missing.textContent = 'Photo unavailable';
    element.append(missing);
  }
  const info = document.createElement('div');
  for (const [index, text] of [student.name, student.number, student.programme, student.status].entries()) {
    const line = document.createElement(index === 0 ? 'h3' : 'p');
    line.textContent = text;
    info.append(line);
  }
  const fields = document.createElement('dl');
  fields.className = 'verification-profile-fields';
  const validity = student.validityStartYear && student.validityEndYear
    ? student.validityStartYear + '\u2013' + student.validityEndYear : null;
  for (const [label, value] of [['Hall', student.hall], ['Campus', student.campus],
    ['Nationality', student.nationality], ['Validity', validity]]) {
    const term = document.createElement('dt');
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value || 'Not specified';
    fields.append(term, description);
  }
  info.append(fields);
  element.append(info);
}

