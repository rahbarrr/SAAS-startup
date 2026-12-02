const { readdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const root = "docs/redesign-evidence";
const captures = readdirSync(join(root, "authenticated")).filter((file) =>
  /\.(jpg|png)$/.test(file) && file !== "android-employee-outside-gps.png"
);
const comparisons = [
  [
    "Manager dashboard",
    "../references/manager-web.png",
    "authenticated/manager-dashboard-desktop.jpg",
  ],
  [
    "Admin dashboard",
    "../references/admin-web.png",
    "authenticated/admin-dashboard-desktop.jpg",
  ],
  [
    "Reports",
    "../references/reports-web.png",
    "authenticated/manager-reports-desktop.jpg",
  ],
  [
    "Employee Today",
    "../references/employee-mobile.png",
    "authenticated/android-employee-today.png",
  ],
  [
    "Trip detail",
    "../references/trip-mobile.png",
    "authenticated/android-employee-trip.png",
  ],
  [
    "Check-in",
    "../references/visit-mobile.png",
    "android-simulated-store-gps.png",
  ],
];
const figure = (src, label) =>
  `<figure><a href="${encodeURI(src)}"><img src="${encodeURI(src)}" loading="lazy" alt="${label}"></a><figcaption>${label}</figcaption></figure>`;
writeFileSync(
  join(root, "gallery.html"),
  `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>FieldTrack acceptance gallery</title>
<style>
:root{color-scheme:light dark}body{font:1rem system-ui;max-width:90rem;margin:auto;padding:2rem;line-height:1.5}h1,h2,h3{line-height:1.2}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem}figure{margin:0;border:1px solid GrayText;border-radius:.5rem;padding:.75rem}img{display:block;width:100%;height:19rem;object-fit:contain;object-position:top}figcaption{margin-top:.5rem}a:focus-visible{outline:3px solid LinkText;outline-offset:4px}
</style>
<main><h1>FieldTrack acceptance gallery</h1><p>Local synthetic workspaces. Select an image to view its full size.</p>
<h2>Before and after</h2><p>The before image is the earlier branch checkpoint. The after image shows the authenticated report.</p>
<div class="grid">${figure("reports-review-before.jpg", "Earlier report checkpoint")}${figure("authenticated/manager-reports-desktop.jpg", "Current manager report")}</div>
<h2>Design reference comparisons</h2><p>The supplied reference shows a proposed active visit. The Android capture shows the foreground check-in with simulated GPS.</p>
${comparisons.map(([title, reference, current]) => `<section><h3>${title}</h3><div class="grid">${figure(reference, "Supplied design reference")}${figure(current, "Actual application capture")}</div></section>`).join("\n")}
<h2>Application captures</h2><p>Android location screenshots use simulated GPS. The web captures use fixture accounts.</p><div class="grid">${captures.map((file) => figure("authenticated/" + file, file.replace(/\.[^.]+$/, "").replaceAll("-", " "))).join("\n")}</div></main></html>
`
);
