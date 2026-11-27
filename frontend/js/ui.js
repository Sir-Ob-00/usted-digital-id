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
  element.append(info);
}

