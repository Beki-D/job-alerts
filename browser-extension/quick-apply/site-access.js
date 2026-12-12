/** Match just the HTTPS hostname selected for this application. */
export function sitePermission(destination) {
  const url = new URL(destination);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !url.hostname.includes('.')
    || /^\d+(?:\.\d+){3}$/.test(url.hostname) || /\.(?:localhost|local|internal|lan|home|test|invalid)\.?$/i.test(url.hostname)) {
    throw new Error('Quick Apply needs a public HTTPS application site.');
  }
  return `https://${url.hostname}/*`;
}
