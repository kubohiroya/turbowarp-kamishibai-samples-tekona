import assert from 'node:assert/strict';

export const appFavicon = '<link rel="icon" type="image/png" sizes="256x256" href="https://kubohiroya.github.io/turbowarp-kamishibai-app/favicon.png">';

/** Change only the document head, leaving the site's brand images and packaged scripts intact. */
export function withAppFavicon(html: string): string {
  const end = html.indexOf('</head>');
  assert(end >= 0, 'Missing HTML head for App favicon');
  const head = html.slice(0, end);
  const icon = /<link rel="icon"[^>]*>/u;
  return (icon.test(head) ? head.replace(icon, appFavicon) : head + appFavicon + '\n') + html.slice(end);
}
