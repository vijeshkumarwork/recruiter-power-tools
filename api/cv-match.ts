import {
  MAX_RESUMES_PER_BATCH,
  runCandidateTriageBatch,
  type UploadedResumeFile,
} from '../server/cvMatcherBrain.ts';
import { validateJdInput } from '../server/jdBrain.ts';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json(
      { error: 'Unable to read uploaded form data. Try uploading fewer or smaller resume files.' },
      { status: 400 }
    );
  }

  const rawJdText = formData.get('jdText');
  const validated = validateJdInput(typeof rawJdText === 'string' ? rawJdText : '');
  if (!validated.ok) {
    return Response.json({ error: validated.message }, { status: 400 });
  }

  const rawEntries = formData.getAll('resumes');
  const files: UploadedResumeFile[] = [];

  for (const entry of rawEntries) {
    if (files.length >= MAX_RESUMES_PER_BATCH) {
      return Response.json(
        { error: `Maximum ${MAX_RESUMES_PER_BATCH} resume files allowed per batch.` },
        { status: 400 }
      );
    }
    if (typeof entry === 'string') continue;
    if (entry.size > MAX_FILE_BYTES) {
      return Response.json(
        { error: 'Each resume file must be 10 MB or smaller.' },
        { status: 400 }
      );
    }
    const ab = await entry.arrayBuffer();
    files.push({
      filename: entry.name || 'resume.pdf',
      mimetype: entry.type || '',
      buffer: Buffer.from(ab),
    });
  }

  if (files.length === 0) {
    return Response.json(
      { error: 'Please upload at least 1 PDF or DOCX resume.' },
      { status: 400 }
    );
  }

  const preferOllamaRaw = formData.get('preferOllama');
  const preferOllama = preferOllamaRaw !== 'false';

  try {
    const result = await runCandidateTriageBatch({
      jdText: validated.text,
      files,
      preferOllama,
    });
    return Response.json({ data: result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to run candidate triage.';
    return Response.json({ error: message }, { status: 500 });
  }
}
