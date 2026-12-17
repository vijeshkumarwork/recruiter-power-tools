import {
  MAX_EMAIL_UPLOAD_FILES,
  parseEmailSourceFiles,
  type EmailUploadFile,
} from '../../server/emailOutreachBrain.ts';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  try {
    const formData = await request.formData();
    const entries = formData.getAll('files');
    const files: EmailUploadFile[] = [];

    for (const entry of entries) {
      if (files.length >= MAX_EMAIL_UPLOAD_FILES) break;
      if (typeof entry === 'string') continue;
      if (entry.size > MAX_FILE_BYTES) {
        return Response.json(
          { error: 'Each uploaded file must be 10 MB or smaller.' },
          { status: 400 }
        );
      }
      const ab = await entry.arrayBuffer();
      files.push({
        filename: entry.name || 'candidates.csv',
        mimetype: entry.type || '',
        buffer: Buffer.from(ab),
      });
    }

    if (files.length === 0) {
      return Response.json(
        { error: 'Please select at least 1 CSV, TSV, XLSX, PDF, DOCX, or TXT file.' },
        { status: 400 }
      );
    }

    const result = await parseEmailSourceFiles(files);
    return Response.json({ data: result });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to parse uploaded email source files.';
    return Response.json({ error: message }, { status: 500 });
  }
}
