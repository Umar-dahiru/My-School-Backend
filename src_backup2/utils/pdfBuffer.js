import { PassThrough } from 'node:stream';


/**
 * Run one of the stream...Pdf(res, ...) functions, but collect the PDF in memory
 * instead of sending it to the browser. Used to put many PDFs into one ZIP.
 *
 *   const pdf = await renderToBuffer((res) => streamReportPdf(res, { ... }));
 */
export function renderToBuffer(draw) {
  return new Promise((resolve, reject) => {
    const sink = new PassThrough();
    const chunks = [];

    sink.setHeader = () => {}; // the PDF functions set headers; there is no browser here
    sink.on('data', (chunk) => chunks.push(chunk));
    sink.on('end', () => resolve(Buffer.concat(chunks)));
    sink.on('error', reject);

    try {
      draw(sink);
    } catch (error) {
      reject(error);
    }
  });
}


/** Send a ZIP to the browser as a download. */
export function sendZip(res, zip, fileName) {
  const safe = String(fileName || 'download').replace(/[^\w\- ()]+/g, '').trim() || 'download';

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safe}.zip"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(zip);
}
