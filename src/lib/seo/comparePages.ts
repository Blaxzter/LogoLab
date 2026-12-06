// The comparison pages: /compare (every tool in one table) and /compare/<tool> (one tool,
// in depth). Static HTML, written by the build into compare.html's template
// (scripts/routePages.ts), so a crawler and an AI answer engine read all of it without
// running a script.
//
// Two rules the copy keeps, and that are easy to break when a page is added:
//   - A claim about another tool is a FACT ITS OWN SITE STATES (price, upload, licence,
//     colour support), with the page it came from in `sources` and the date it was read in
//     CHECKED. Never a judgement of how well it traces.
//   - A quality number exists only where LogoLab's public benchmark measured that tool on
//     the same cases (Potrace, VTracer), and the page says which cases and links the run.
//
// The pages are content, so they live with the rest of the site's copy (routeCopy.ts).

import { ORIGIN } from './routeCopy.ts'

/** The day the facts about the other tools were read off their sites. */
export const CHECKED = '2026-12-06'

export interface CompareSection {
  h2: string
  /** Trusted HTML, written in this file. */
  html: string
}

export interface ComparePage {
  /** `/compare` or `/compare/<slug>`. */
  path: string
  /** Breadcrumb label, and the link text other comparison pages use. */
  nav: string
  title: string
  description: string
  kicker: string
  h1: string
  /** Trusted HTML. */
  lede: string
  sections: CompareSection[]
  faq: { q: string; a: string }[]
  sources: { label: string; url: string }[]
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const strip = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

export const COMPARE_BASE = '/compare'

const BENCH = '/labs/bench'
const HF = 'https://huggingface.co/datasets/Blaxzter/logolab-bench'
const disclosure = `We built that benchmark, and LogoLab is developed against the same image sets, so read these numbers as our measurement rather than an independent one. Every trace, every score and the code that produced them are public: <a href="${BENCH}">the benchmark page</a>, <a href="${HF}">the dataset on Hugging Face</a>.`

const SRC = {
  vaiPricing: { label: 'Vectorizer.AI: pricing', url: 'https://vectorizer.ai/pricing' },
  vaiHome: { label: 'Vectorizer.AI: home page and FAQ', url: 'https://vectorizer.ai/' },
  vaiApi: { label: 'Vectorizer.AI: API documentation', url: 'https://vectorizer.ai/api/documentation' },
  vaiOut: { label: 'Vectorizer.AI: output options', url: 'https://vectorizer.ai/api/outputOptions' },
  vaiPrivacy: { label: 'Vectorizer.AI: privacy policy', url: 'https://vectorizer.ai/policies/privacy' },
  vmPricing: { label: 'Vector Magic: pricing', url: 'https://vectormagic.com/pricing' },
  vmFaq: { label: 'Vector Magic: FAQ', url: 'https://vectormagic.com/support/faq' },
  vmDesktop: { label: 'Vector Magic: Desktop Edition', url: 'https://vectormagic.com/desktop' },
  aiPlans: { label: 'Adobe Illustrator: plans (US)', url: 'https://www.adobe.com/products/illustrator/plans.html' },
  aiPanel: {
    label: 'Adobe Help: Image Trace panel options',
    url: 'https://helpx.adobe.com/illustrator/desktop/manage-objects/traces-mockups-symbols/image-trace-panel-options.html',
  },
  aiPresets: {
    label: 'Adobe Help: Image Trace presets',
    url: 'https://helpx.adobe.com/illustrator/desktop/manage-objects/traces-mockups-symbols/image-trace-presets.html',
  },
  express: {
    label: 'Adobe Express: free SVG converter',
    url: 'https://www.adobe.com/express/feature/image/convert/svg',
  },
  inkRelease: { label: 'Inkscape: current release', url: 'https://inkscape.org/release/' },
  inkTracing: {
    label: 'Inkscape: tracing tutorial',
    url: 'https://inkscape.org/doc/tutorials/tracing/tutorial-tracing.html',
  },
  inkScans: {
    label: 'Inkscape beginners’ guide: tracing an image',
    url: 'https://inkscape-manuals.readthedocs.io/en/latest/tracing-an-image.html',
  },
  inkPixel: {
    label: 'Inkscape: tracing pixel art',
    url: 'https://inkscape.org/doc/tutorials/tracing-pixelart/tutorial-tracing-pixelart.html',
  },
  svgcode: { label: 'SVGcode: source and README', url: 'https://github.com/tomayac/SVGcode' },
  svgcodePrivacy: { label: 'SVGcode: privacy policy', url: 'https://svgco.de/privacy-policy.html' },
  vio: { label: 'vectorizer.io: pricing', url: 'https://www.vectorizer.io/pricing/' },
  vioPrivacy: { label: 'vectorizer.io: privacy policy', url: 'https://www.vectorizer.io/privacypolicy/' },
  vtracer: { label: 'VTracer: source and README', url: 'https://github.com/visioncortex/vtracer' },
  recraft: { label: 'Recraft: AI image vectorizer', url: 'https://www.recraft.ai/ai-image-vectorizer' },
  recraftPricing: { label: 'Recraft: pricing and FAQ', url: 'https://www.recraft.ai/pricing' },
  recraftTerms: { label: 'Recraft: terms of service', url: 'https://www.recraft.ai/terms' },
  logolab: { label: 'LogoLab: source code (MIT)', url: 'https://github.com/Blaxzter/LogoLab' },
}

/** What LogoLab is, in the same terms every page compares the others in. */
const US = {
  price: 'Free. Every download, no account, no watermark, no usage limit.',
  runs: 'In your browser. The image never leaves your device, and it works offline once loaded.',
  colour: 'Full colour as one map of shapes that share their edges, with linear and radial gradients.',
  strokes: 'Line art can come back as real strokes along the centre of each line.',
  out: 'SVG, plus PNG, ICO and a web manifest for app icons.',
  api: 'An MCP server and a CLI on npm (<code>npx -y logolab</code>), for coding agents and scripts.',
  licence: '<a href="https://github.com/Blaxzter/LogoLab">MIT</a>',
}

const row = (cells: string[], us = false) =>
  `<tr${us ? ' class="is-us"' : ''}><th scope="row">${cells[0]}</th>${cells
    .slice(1)
    .map((c) => `<td>${c}</td>`)
    .join('')}</tr>`
const table = (head: string[], rows: string[], caption?: string) =>
  `<div class="tbl"><table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody>${caption ? `<caption>${caption}</caption>` : ''}</table></div>`
/** Two tools, one row per question. */
const versus = (them: string, rows: [string, string, string][]) =>
  `<div class="tbl tbl--vs"><table><thead><tr><th scope="col"></th><th scope="col">LogoLab</th><th scope="col">${them}</th></tr></thead><tbody>${rows
    .map(
      ([q, a, b]) =>
        `<tr><th scope="row">${q}</th><td data-label="LogoLab">${a}</td><td data-label="${them}">${b}</td></tr>`,
    )
    .join('')}</tbody></table></div>`

export const COMPARE_PAGES: ComparePage[] = [
  {
    path: COMPARE_BASE,
    nav: 'All tools',
    title: 'Free vectorizers compared: LogoLab, Vectorizer.AI, Inkscape, Illustrator | LogoLab',
    description:
      'What each PNG to SVG vectorizer costs, where it runs and what it outputs: LogoLab, Vectorizer.AI, Vector Magic, Illustrator, Inkscape, SVGcode, Recraft and more.',
    kicker: 'Compare',
    h1: 'Image to SVG vectorizers, side by side',
    lede: 'Several of the best-known vectorizers let you preview for free and charge for the download, and every web service on this list traces on its own server. This page lists what each tool costs, where it runs and what it gives you back, taken from each tool’s own site. LogoLab is free, open source and runs in your browser.',
    sections: [
      {
        h2: 'The short version',
        html: table(
          ['Tool', 'Free to download an SVG?', 'Paid plans', 'Where it runs', 'Output'],
          [
            row(['LogoLab', 'Yes, everything', 'None', 'Your browser, offline too', 'SVG, PNG, ICO'], true),
            row([
              '<a href="/compare/vectorizer-ai">Vectorizer.AI</a>',
              'Preview only',
              'US$9.99/month (web); API from US$9.99 for 50 credits',
              'Their server',
              'SVG, EPS, DXF, PDF, PNG',
            ]),
            row([
              'Vector Magic',
              'Preview only',
              'US$9.49/month online; US$295 once for the desktop app',
              'Their server, or desktop',
              'SVG, EPS, PDF (desktop adds AI, DXF)',
            ]),
            row([
              '<a href="/compare/illustrator-image-trace">Illustrator Image Trace</a>',
              '7-day trial',
              'US$22.99/month (annual plan, billed monthly)',
              'Desktop app',
              'Illustrator’s formats, SVG among them',
            ]),
            row(['Adobe Express SVG converter', 'Yes', 'None for this tool', 'Adobe’s server', 'SVG']),
            row([
              '<a href="/compare/inkscape-trace-bitmap">Inkscape Trace Bitmap</a>',
              'Yes (GPL)',
              'None',
              'Desktop app, offline',
              'SVG',
            ]),
            row(['SVGcode', 'Yes (GPL)', 'None', 'Your browser', 'SVG']),
            row(['VTracer', 'Yes (MIT library and CLI)', 'None', 'Your machine', 'SVG']),
            row(['vectorizer.io', 'No free plan', '€4.99 for a week; €8.99/month', 'Their server', 'SVG, EPS, DXF']),
            row([
              'Recraft vectorizer',
              'With sign-in, 3 uploads a day; free-plan images are owned by Recraft, public and not for commercial use',
              'From US$10/month, billed annually',
              'Their server',
              'SVG',
            ]),
          ],
          'Prices as each tool’s site listed them on the date at the top, in the currency it showed. Sources at the end.',
        ),
      },
      {
        h2: 'Where they differ',
        html: `<p><strong>The download.</strong> Vectorizer.AI and Vector Magic, both made by Cedar Lake Ventures, trace and preview for free and ask for a subscription to save the result. vectorizer.io has no free plan. Recraft’s free plan keeps ownership of what it produces. Inkscape, SVGcode, VTracer and LogoLab are open source and free outright.</p>
<p><strong>The upload.</strong> The web services trace on their own servers, so your image goes there first. Their policies say how long they keep it (sources below). Inkscape and VTracer run on your machine; SVGcode and LogoLab run in the browser tab, so nothing is sent anywhere.</p>
<p><strong>Colour.</strong> The Potrace family (Inkscape’s default tracer, SVGcode) traces one ink at a time; for colour, Inkscape stacks one traced object per colour scan. VTracer stacks or cuts out layers. Vectorizer.AI and LogoLab both build one map in which neighbouring shapes share a single edge, so no hairline gap opens between two colours when the SVG is scaled. Vector Magic’s FAQ says gradients come out as bands of flat colour; Adobe documents a linear gradient option in Image Trace; LogoLab traces linear and radial gradients.</p>
<p><strong>Lines.</strong> Inkscape (through Autotrace) and LogoLab can trace a drawing along the centre of its lines, so a line icon comes back as editable strokes instead of thin filled outlines. Vectorizer.AI’s stroke modes stroke the outlines of shapes, which is meant for laser engraving and vinyl cutting.</p>`,
      },
      {
        h2: 'Measured, where we could',
        html: `<p>Two of these tracers are in LogoLab’s public benchmark, run on the same images as LogoLab and scored against the SVG each image was drawn from. Medians per image, traced from a 512 px PNG:</p>
${table(
  ['', 'Images', 'Colour error (mean ΔE)', 'Nodes', 'Lower colour error'],
  [
    `<tr><th scope="row">LogoLab vs VTracer (default settings)</th><td class="num">456 in colour</td><td class="num">0.08 vs 1.08</td><td class="num">103 vs 238</td><td class="num">LogoLab on 454 of 456</td></tr>`,
    `<tr><th scope="row">LogoLab vs Potrace (Inkscape’s engine)</th><td class="num">251 in one ink</td><td class="num">0.017 vs 0.071</td><td class="num">48 vs 80</td><td class="num">LogoLab on 245 of 251</td></tr>`,
  ],
  'Potrace traces one ink, so it is only scored on one-ink images, with its output painted in the image’s ink.',
)}
<p>${disclosure} Vectorizer.AI, Vector Magic and Illustrator are not in it, so this page makes no claim about how well they trace. Try your own image in both.</p>`,
      },
    ],
    faq: [
      {
        q: 'What is the best free vectorizer?',
        a: 'It depends on the image and on what you need back. For a logo or icon you want as an SVG without paying or uploading it, LogoLab and Inkscape are both free; LogoLab runs in the browser and traces colour as shared edges, Inkscape is a full desktop editor. For EPS or DXF output, the paid services cover formats LogoLab does not write.',
      },
      {
        q: 'Which vectorizers do not upload my image?',
        a: 'Inkscape, VTracer and the Vector Magic desktop app run on your computer. SVGcode and LogoLab run inside the browser tab. The web services (Vectorizer.AI, Vector Magic online, vectorizer.io, Recraft, Adobe Express) process the image on their servers.',
      },
    ],
    sources: [
      SRC.vaiPricing,
      SRC.vaiHome,
      SRC.vaiPrivacy,
      SRC.vmPricing,
      SRC.vmFaq,
      SRC.aiPlans,
      SRC.aiPanel,
      SRC.express,
      SRC.inkRelease,
      SRC.inkTracing,
      SRC.svgcode,
      SRC.svgcodePrivacy,
      SRC.vtracer,
      SRC.vio,
      SRC.vioPrivacy,
      SRC.recraftPricing,
      SRC.recraftTerms,
    ],
  },
  {
    path: `${COMPARE_BASE}/vectorizer-ai`,
    nav: 'Vectorizer.AI',
    title: 'Free Vectorizer.AI alternative: PNG to SVG with no upload | LogoLab',
    description:
      'LogoLab is a free, open-source alternative to Vectorizer.AI. It traces PNG and JPG into SVG in your browser, with no upload and no subscription to download.',
    kicker: 'Compare · Vectorizer.AI',
    h1: 'A free alternative to Vectorizer.AI',
    lede: 'LogoLab is a free, open-source alternative to Vectorizer.AI. It traces a PNG, JPG or WebP into SVG paths inside your browser, so the image is never uploaded and the download costs nothing. Vectorizer.AI lets you upload and preview as many images as you like; saving the result needs its US$9.99 a month plan.',
    sections: [
      {
        h2: 'Side by side',
        html: versus('Vectorizer.AI', [
          ['Price', US.price, 'Upload and preview free. Downloads need the web plan, US$9.99/month.'],
          ['Where it runs', US.runs, 'On their server. The page runs in your browser; the tracing does not.'],
          [
            'Your image',
            'Stays on your device.',
            'Kept 24 hours, then deleted, says their FAQ. Their privacy policy has broader wording; see below.',
          ],
          [
            'Colour',
            US.colour,
            'Full colour with alpha; the palette is detected and adjustable. Neighbouring shapes share edges.',
          ],
          ['Lines', US.strokes, 'Stroke modes that outline shapes, for laser engraving and vinyl cutting.'],
          ['Output', US.out, 'SVG, EPS, DXF, PDF and PNG.'],
          [
            'Size',
            'Traces up to 2048 px on the long side (4096 in high detail).',
            '3 megapixels and 30 MB on the web app.',
          ],
          [
            'API',
            US.api,
            'A REST API with SDKs and a CLI, paid in credits: 50 for US$9.99, down to US$0.05 a credit at volume.',
          ],
          ['Licence', US.licence, 'Proprietary.'],
        ]),
      },
      {
        h2: 'When Vectorizer.AI is the better pick',
        html: `<ul>
<li>You need <strong>EPS, DXF or PDF</strong>. LogoLab writes SVG (and PNG and ICO for icons), nothing else.</li>
<li>You cut vinyl or engrave, and want its stroke modes for that.</li>
<li>You run thousands of images through a hosted API and would rather pay per image than host anything.</li>
<li>We have not benchmarked it, so we cannot say which of the two traces your image better. Both preview for free, so try your image in both.</li>
</ul>`,
      },
      {
        h2: 'When LogoLab is',
        html: `<ul>
<li>You want the SVG without a subscription, an account or a watermark.</li>
<li>The image should not leave your machine: an unreleased logo, a client’s mark, anything under NDA. LogoLab does the work in the browser tab and works offline.</li>
<li>It is line art. LogoLab can return each line as one stroke along its centre, which is what a line icon was drawn as.</li>
<li>The logo is headed for a website or an app. The same page exports the favicon, the PWA and Android icons and the web manifest from the vector.</li>
<li>A coding agent does the work. <code>npx -y logolab</code> runs the same tracer as an MCP server or from the shell, on your machine.</li>
</ul>`,
      },
      {
        h2: 'Where your image goes',
        html: `<p>Vectorizer.AI’s FAQ says it keeps uploaded images and results for 24 hours and deletes them shortly after. Its privacy policy (in effect since May 2018) is wider: records not tied to an account are deleted or anonymised within a year, records tied to an account are kept indefinitely, and images may be used to improve its processing. Both are linked below. LogoLab has no server that sees the image, because the tracing runs in your browser.</p>`,
      },
      {
        h2: 'Vector Magic, from the same company',
        html: `<p>Vector Magic is Cedar Lake Ventures’ older tracer and works the same way: trace and preview free, pay to download. The online edition is US$9.49 a month and the desktop app US$295 once. Its FAQ says gradients are converted to bands of flat colour, and that the desktop app uses a different engine from the online one.</p>`,
      },
    ],
    faq: [
      {
        q: 'Is there a free alternative to Vectorizer.AI?',
        a: 'Yes. LogoLab is free and open source (MIT) and converts PNG, JPG and WebP to SVG in the browser, with no upload, no account and no watermark. Inkscape’s Trace Bitmap is a free desktop option.',
      },
      {
        q: 'Can I download from Vectorizer.AI for free?',
        a: 'Only its example images. Uploading, tracing and previewing are free; downloading a result needs a subscription (US$9.99 a month for the web app when we checked).',
      },
      {
        q: 'Is LogoLab an AI vectorizer?',
        a: 'No trained model draws the paths. LogoLab splits the image into regions and fits lines, arcs and curves to their edges, which is why it can run in a browser tab. The only AI model in the app is the optional background remover.',
      },
      {
        q: 'Do neighbouring colours leave gaps in LogoLab’s SVG?',
        a: 'No. Two colours that touch share one edge in the output, so no hairline of background shows between them at any zoom.',
      },
    ],
    sources: [
      SRC.vaiPricing,
      SRC.vaiHome,
      SRC.vaiApi,
      SRC.vaiOut,
      SRC.vaiPrivacy,
      SRC.vmPricing,
      SRC.vmFaq,
      SRC.vmDesktop,
      SRC.logolab,
    ],
  },
  {
    path: `${COMPARE_BASE}/inkscape-trace-bitmap`,
    nav: 'Inkscape Trace Bitmap',
    title: 'Inkscape Trace Bitmap vs LogoLab: Potrace, colour and line art | LogoLab',
    description:
      'Inkscape’s Trace Bitmap and LogoLab are both free. How they differ on colour, line art and setup, with benchmark numbers for Potrace, the engine behind Inkscape’s tracer.',
    kicker: 'Compare · Inkscape',
    h1: 'Inkscape Trace Bitmap or LogoLab?',
    lede: 'Both are free and open source. Inkscape is a full desktop vector editor whose tracer is derived from Potrace. LogoLab is a tracer and icon exporter that runs in the browser. On one-ink art, where Potrace can be measured fairly, LogoLab’s public benchmark has both side by side.',
    sections: [
      {
        h2: 'Side by side',
        html: versus('Inkscape Trace Bitmap', [
          ['Price', 'Free, MIT licensed.', 'Free, GPL licensed.'],
          ['Where it runs', US.runs, 'A desktop app for Windows, macOS and Linux, offline. Current stable: 1.4.4.'],
          [
            'Engine',
            'Its own planar tracer: regions, shared edges, then lines, arcs and curves fitted to them.',
            'A tracer derived from Potrace, plus Autotrace for centreline tracing and libdepixelize for pixel art.',
          ],
          ['Colour', US.colour, 'Multiple scans: one traced object per colour, stacked on top of each other.'],
          ['Lines', US.strokes, 'Centreline tracing through Autotrace.'],
          [
            'Settings',
            'Picks colour or one ink, and whether to trace gradients, for each image; every setting can be overridden.',
            'You pick the mode, the threshold or the number of scans.',
          ],
          [
            'After the trace',
            'Node editing, booleans and text in the built-in editor; app icons and a favicon from the vector.',
            'All of Inkscape.',
          ],
        ]),
      },
      {
        h2: 'Measured: Potrace and LogoLab on one-ink art',
        html: `<p>Potrace traces one ink against a background, so the fair test is one-ink art: 251 images (201 line icons from Feather, Lucide and Tabler, 47 single-colour logos and 3 others), each traced from a PNG and scored against the SVG it was drawn from. Potrace runs with its default settings, and its black output is painted in the image’s ink, as LogoLab’s is.</p>
${table(
  ['Median per image', 'LogoLab', 'Potrace'],
  [
    `<tr><th scope="row">Colour error (mean ΔE)</th><td class="num">0.017</td><td class="num">0.071</td></tr>`,
    `<tr><th scope="row">Nodes</th><td class="num">48</td><td class="num">80</td></tr>`,
    `<tr><th scope="row">File size (gzip)</th><td class="num">900 B</td><td class="num">1214 B</td></tr>`,
    `<tr><th scope="row">Edge error, 49 images with an outline answer key</th><td class="num">0.06 px</td><td class="num">0.22 px</td></tr>`,
    `<tr><th scope="row">Kinks where the drawing is smooth</th><td class="num">2</td><td class="num">1</td></tr>`,
  ],
  'LogoLab had the lower colour error on 245 of the 251 images.',
)}
<p>Potrace leaves fewer kinks where the drawing is smooth. LogoLab places the edge closer to where it was drawn, with fewer nodes. ${disclosure}</p>
<p>This measures Potrace, the engine, and not Inkscape’s whole dialog. Inkscape adds its own pre-filters, and its colour mode stacks several Potrace passes, which the benchmark does not run.</p>`,
      },
      {
        h2: 'Which to use',
        html: `<ul>
<li><strong>Inkscape</strong> if you will keep editing in a full vector editor anyway, if you want to set the threshold yourself, or for pixel art, which its libdepixelize mode is built for.</li>
<li><strong>LogoLab</strong> for colour art that should come back as one clean set of shapes, for line icons you want as strokes, or when you want the SVG and the app icons without installing anything.</li>
</ul>
<p><strong>SVGcode</strong> sits in between: Potrace compiled to run in the browser, free and local like LogoLab, with Potrace’s approach to colour.</p>`,
      },
    ],
    faq: [
      {
        q: 'Does Inkscape use Potrace?',
        a: 'Its Trace Bitmap tracer is derived from Potrace, by Peter Selinger. Centreline tracing in Inkscape comes from Autotrace, and pixel art tracing from libdepixelize.',
      },
      {
        q: 'Why do colour traces from Inkscape have overlapping shapes?',
        a: 'With multiple scans, Inkscape traces each colour separately and stacks the results, one object per scan. LogoLab traces all colours as one map in which neighbouring shapes share an edge.',
      },
    ],
    sources: [SRC.inkRelease, SRC.inkTracing, SRC.inkScans, SRC.inkPixel, SRC.svgcode, SRC.svgcodePrivacy, SRC.logolab],
  },
  {
    path: `${COMPARE_BASE}/illustrator-image-trace`,
    nav: 'Illustrator Image Trace',
    title: 'Free alternative to Illustrator Image Trace: PNG to SVG online | LogoLab',
    description:
      'Turn a PNG logo into SVG without an Illustrator subscription. How LogoLab compares with Image Trace and Adobe Express on price, colour, gradients and privacy.',
    kicker: 'Compare · Adobe Illustrator',
    h1: 'A free alternative to Illustrator’s Image Trace',
    lede: 'Image Trace is part of Adobe Illustrator, which costs US$22.99 a month on the annual plan. If what you need is a clean SVG of a logo or an icon, LogoLab does that tracing for free in your browser, without an account or an upload.',
    sections: [
      {
        h2: 'Side by side',
        html: versus('Illustrator Image Trace', [
          [
            'Price',
            US.price,
            'Part of Illustrator: US$22.99/month on the annual plan billed monthly, with a 7-day trial.',
          ],
          ['Where it runs', US.runs, 'In the Illustrator desktop app.'],
          [
            'Presets',
            'Picks colour or one ink, and whether to trace gradients, from what it measures in each image; each can be overridden.',
            'Auto-Color, High Color, Low Color, Grayscale, Black and White, Outline, with palette, colour count, paths, corners and noise settings.',
          ],
          ['Colour', US.colour, 'Colour, grayscale or black and white; shapes can abut or overlap.'],
          [
            'Gradients',
            'Linear and radial, traced from the image.',
            'Adobe’s panel documentation lists an option that detects linear gradients.',
          ],
          ['Lines', US.strokes, 'Can create strokes for features up to a set width.'],
          [
            'After the trace',
            'Node editing, booleans and text in the built-in editor; app icons and a favicon from the vector.',
            'All of Illustrator.',
          ],
        ]),
      },
      {
        h2: 'When Illustrator is the better pick',
        html: `<p>If you already pay for it and the trace is one step in a larger design, stay in Illustrator: the traced artwork is right where you go on editing it, with every tool and format Illustrator has. Image Trace also gives fine manual control over palette, paths and corners.</p>`,
      },
      {
        h2: 'When LogoLab is',
        html: `<ul>
<li>You need the vector of a logo or icon and nothing else, and do not want a subscription for it.</li>
<li>The image should stay on your machine.</li>
<li>The art is flat colour that should come out as clean shapes with shared edges, or line art that should come out as strokes.</li>
<li>The next step is a website or an app: favicon, PWA, Android and Apple icons come from the same vector.</li>
</ul>`,
      },
      {
        h2: 'What about Adobe Express?',
        html: `<p>Adobe Express has a free PNG and JPG to SVG converter, described as powered by Illustrator, for files up to 40 MB. It works by uploading the image under Adobe’s terms. Its page does not list colour or tracing settings.</p>`,
      },
    ],
    faq: [
      {
        q: 'Can I vectorize a logo without Illustrator?',
        a: 'Yes. LogoLab is free and runs in the browser: drop in a PNG, JPG or WebP and download the SVG. Inkscape’s Trace Bitmap is a free desktop option.',
      },
      {
        q: 'Is the SVG from LogoLab editable?',
        a: 'Yes. It is made of real paths with nodes you can move, in LogoLab’s own editor or in Illustrator, Inkscape or Figma. It is not a picture wrapped in an SVG file.',
      },
    ],
    sources: [SRC.aiPlans, SRC.aiPanel, SRC.aiPresets, SRC.express, SRC.logolab],
  },
]

export const compareFile = (page: ComparePage) => `${page.path.slice(1)}.html`

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

/** The page's <main> content. */
export function compareMain(page: ComparePage, pages: ComparePage[] = COMPARE_PAGES): string {
  const hub = page.path === COMPARE_BASE
  const crumbs = hub
    ? `<a href="/">LogoLab</a> <span aria-hidden="true">/</span> Compare`
    : `<a href="/">LogoLab</a> <span aria-hidden="true">/</span> <a href="${COMPARE_BASE}">Compare</a> <span aria-hidden="true">/</span> ${esc(page.nav)}`
  const others = pages.filter((p) => p.path !== page.path)
  return [
    `<article class="cmpx__in">`,
    `<nav class="crumbs" aria-label="Breadcrumb">${crumbs}</nav>`,
    `<header class="cmpx__head">`,
    `<p class="kicker">${esc(page.kicker)}</p>`,
    `<h1>${esc(page.h1)}</h1>`,
    `<p class="lede">${page.lede}</p>`,
    `<div class="cta"><a class="btn btn--accent" href="/vectorize">Vectorize an image</a><a class="btn btn--line" href="/labs/bench">See the benchmark</a></div>`,
    `<p class="cmpx__date">Facts about other tools checked on <time datetime="${CHECKED}">${longDate(CHECKED)}</time>.</p>`,
    `</header>`,
    ...page.sections.map((s) => `<section class="cmpx__sec"><h2>${esc(s.h2)}</h2>${s.html}</section>`),
    page.faq.length
      ? `<section class="cmpx__sec"><h2>Questions</h2><div class="faq">${page.faq
          .map((f) => `<details><summary>${esc(f.q)}</summary><p>${f.a}</p></details>`)
          .join('')}</div></section>`
      : '',
    page.sources.length
      ? `<section class="cmpx__sec cmpx__sources"><h2>Sources</h2><ol>${page.sources
          .map((s) => `<li><a href="${esc(s.url)}" rel="noopener">${esc(s.label)}</a></li>`)
          .join('')}</ol></section>`
      : '',
    others.length
      ? `<nav class="cmpx__more" aria-label="Other comparisons"><h2>Other comparisons</h2><ul>${others
          .map((p) => `<li><a href="${p.path}">${esc(p.nav)}</a></li>`)
          .join('')}</ul></nav>`
      : '',
    `</article>`,
  ].join('\n')
}

/** Structured data: the breadcrumb, and the questions (as FAQPage) when there are any. */
export function compareLd(page: ComparePage): object {
  const url = ORIGIN + page.path
  const crumbs = [
    { name: 'LogoLab', item: `${ORIGIN}/` },
    { name: 'Compare', item: ORIGIN + COMPARE_BASE },
    ...(page.path === COMPARE_BASE ? [] : [{ name: page.nav, item: url }]),
  ]
  const graph: object[] = [
    {
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, ...c })),
    },
  ]
  if (page.faq.length) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: page.faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: strip(f.a) },
      })),
    })
  }
  return { '@context': 'https://schema.org', '@graph': graph }
}

/**
 * compare.html's template with `page` in it. Like renderRoutePage, every substitution must
 * land, or a page ships with the template's empty description or the hub's canonical.
 */
export function renderComparePage(template: string, page: ComparePage, pages: ComparePage[] = COMPARE_PAGES): string {
  const url = ORIGIN + page.path
  // A `</script>` inside the JSON would end the tag early.
  const ld = JSON.stringify(compareLd(page)).replace(/</g, '\\u003c')
  // Replacement FUNCTIONS: a page's text holds prices ("$9.99"), and a replacement string
  // would read "$9" as a capture group.
  const wrap = (value: string) => (_: string, before: string, after: string) => before + value + after
  const swaps: [RegExp, (...m: string[]) => string][] = [
    [/<title>[^<]*<\/title>/, () => `<title>${esc(page.title)}</title>`],
    [/(<meta\s+name="description"\s+content=")[^"]*(")/, wrap(esc(page.description))],
    [/(<link\s+rel="canonical"\s+href=")[^"]*(")/, wrap(url)],
    [/(<meta\s+property="og:url"\s+content=")[^"]*(")/, wrap(url)],
    [/(<meta\s+property="og:title"\s+content=")[^"]*(")/, wrap(esc(page.title))],
    [/(<meta\s+property="og:description"\s+content=")[^"]*(")/, wrap(esc(page.description))],
    [/(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, wrap(esc(page.title))],
    [/(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, wrap(esc(page.description))],
    [/(<script type="application\/ld\+json" id="ld">)[^<]*(<\/script>)/, wrap(ld)],
    [
      /<main id="main" class="cmpx"><\/main>/,
      () => `<main id="main" class="cmpx">
${compareMain(page, pages)}
</main>`,
    ],
  ]
  let html = template
  for (const [pattern, replace] of swaps) {
    if (!pattern.test(html)) throw new Error(`compare pages: compare.html has no match for ${pattern}`)
    html = html.replace(pattern, replace)
  }
  return html
}
