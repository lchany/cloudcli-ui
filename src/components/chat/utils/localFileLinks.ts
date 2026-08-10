const stripLineSuffix = (value: string): string => value.replace(/:\d+(?::\d+)?$/, '');

function decodePath(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Returns a server absolute path when a Markdown href can identify one exactly. */
export function absoluteFilePathFromHref(href?: string): string | null {
  const value = stripLineSuffix(href?.trim() ?? '');
  if (!value) {
    return null;
  }

  if (/^file:\/\//i.test(value)) {
    try {
      const fileUrl = new URL(value);
      if (fileUrl.protocol !== 'file:') {
        return null;
      }
      const pathname = decodePath(fileUrl.pathname);
      return /^\/[a-zA-Z]:[\\/]/.test(pathname) ? pathname.slice(1) : pathname;
    } catch {
      return null;
    }
  }

  const decoded = decodePath(value);
  if (decoded.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(decoded) || decoded.startsWith('\\\\')) {
    return decoded;
  }
  return null;
}

/** Builds the public same-origin endpoint used by the Markdown link renderer. */
export function publicLocalFileDownloadHref(absolutePath: string): string {
  return `/api/local-files/download?path=${encodeURIComponent(absolutePath)}`;
}
