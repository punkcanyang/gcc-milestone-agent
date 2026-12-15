export function pdfBytes() {
  const stream = 'BT /F1 12 Tf 40 700 Td (Deliver PDF export) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let content = '%PDF-1.4\n';
  const entries = objects.map((object, i) => {
    const offset = content.length;
    content += `${i+1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  return Buffer.from(content + 'xref\n0 6\n0000000000 65535 f \n' + entries.join('') +
    'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + content.length + '\n%%EOF');
}
