import { jsPDF } from 'jspdf';

function toSafePdfFilename(fileName: string): string {
  const cleaned = fileName
    .replace(/\.pdf$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);
  return `${cleaned || 'Simplified_JD_Brief'}.pdf`;
}

function stripMarkdownMarkers(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .trim();
}

export function buildBriefPdfDocument(params: {
  fileName: string;
  briefMarkdown: string;
  dateLabel?: string;
}): { doc: jsPDF; downloadName: string } {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 42;
  const maxContentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 48;

  let y = 44;

  const ensureSpace = (needed: number) => {
    if (y + needed > bottomLimit) {
      doc.addPage();
      y = 44;
    }
  };

  // Top Header Bar
  doc.setFillColor(19, 27, 46);
  doc.roundedRect(marginX, y - 14, maxContentWidth, 56, 6, 6, 'F');

  doc.setTextColor(147, 197, 253);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('RECRUITER POWERTOOLS · SIMPLIFIED JD BRIEF', marginX + 14, y + 2);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  const titleLines = doc.splitTextToSize(params.fileName.trim() || 'Simplified JD Brief', maxContentWidth - 130);
  doc.text(titleLines[0] || 'Simplified JD Brief', marginX + 14, y + 23);

  const dateText =
    params.dateLabel ||
    new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(dateText, pageWidth - marginX - 14, y + 23, { align: 'right' });

  y += 58;

  const rawLines = params.briefMarkdown.split(/\r?\n/);

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) {
      y += 5;
      continue;
    }

    if (/^\((?:Max\s+\d+\s+words[^)]*)\)$/i.test(line)) {
      continue;
    }

    // Stage heading (## Stage X: ...)
    const stageMatch = line.match(/^#{1,3}\s*(Stage\s+[1-6]\s*:[^\n]*)$/i);
    if (stageMatch) {
      ensureSpace(34);
      y += 6;
      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, y - 6, pageWidth - marginX, y - 6);

      doc.setTextColor(40, 89, 197);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      const wrapped = doc.splitTextToSize(stripMarkdownMarkers(stageMatch[1]), maxContentWidth);
      doc.text(wrapped, marginX, y + 8);
      y += wrapped.length * 14 + 8;
      continue;
    }

    // Sub-heading (### ...)
    if (/^#{3,4}\s+/.test(line)) {
      ensureSpace(22);
      const headingText = stripMarkdownMarkers(line.replace(/^#{3,4}\s+/, ''));
      doc.setTextColor(19, 27, 46);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      const wrapped = doc.splitTextToSize(headingText, maxContentWidth);
      doc.text(wrapped, marginX, y + 4);
      y += wrapped.length * 13 + 4;
      continue;
    }

    // Bullet item
    if (/^[-*•]\s+/.test(line)) {
      const itemText = stripMarkdownMarkers(line.replace(/^[-*•]\s+/, ''));
      doc.setTextColor(51, 65, 85);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      const wrapped = doc.splitTextToSize(itemText, maxContentWidth - 14);
      ensureSpace(wrapped.length * 13 + 4);
      doc.text('•', marginX + 2, y);
      doc.text(wrapped, marginX + 14, y);
      y += wrapped.length * 13 + 3;
      continue;
    }

    // Standard paragraph / key-value line
    const plainLine = stripMarkdownMarkers(line);
    const hasBoldLead = /^\*\*[^*]+:\*\*/.test(line);
    doc.setTextColor(hasBoldLead ? 19 : 51, hasBoldLead ? 27 : 65, hasBoldLead ? 46 : 85);
    doc.setFont('helvetica', hasBoldLead ? 'bold' : 'normal');
    doc.setFontSize(9.5);
    const wrapped = doc.splitTextToSize(plainLine, maxContentWidth);
    ensureSpace(wrapped.length * 13 + 4);
    doc.text(wrapped, marginX, y);
    y += wrapped.length * 13 + 4;
  }

  // Page numbers in footer
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setTextColor(148, 163, 184);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(
      `Page ${i} of ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 24,
      { align: 'right' }
    );
  }

  return {
    doc,
    downloadName: toSafePdfFilename(params.fileName),
  };
}

export function triggerPreparedPdfDownload(doc: jsPDF, downloadName: string): void {
  doc.save(downloadName);
}
