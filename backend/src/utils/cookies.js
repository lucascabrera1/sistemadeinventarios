const COOKIE_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

const parseCookieHeader = (header) => {
  const cookies = Object.create(null);
  const duplicates = new Set();

  if (typeof header !== 'string' || header.length === 0) {
    return { cookies, duplicates };
  }

  for (const segment of header.split(';')) {
    if (segment.trim().length === 0) {
      continue;
    }

    const separatorIndex = segment.indexOf('=');

    if (separatorIndex <= 0) {
      continue;
    }

    const name = segment.slice(0, separatorIndex).trim();
    const value = segment.slice(separatorIndex + 1);

    if (!COOKIE_NAME_PATTERN.test(name)) {
      continue;
    }

    if (Object.hasOwn(cookies, name)) {
      duplicates.add(name);
    }

    cookies[name] = value;
  }

  return { cookies, duplicates };
};

export { parseCookieHeader };
