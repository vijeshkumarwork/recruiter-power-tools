import {
  buildConsolidatedWorkbookBuffer,
  type TriageBatchResponse,
} from '../../server/cvMatcherBrain.ts';

export async function POST(request: Request): Promise<Response> {
  let body: { result?: TriageBatchResponse } | null = null;
  try {
    body = (await request.json()) as { result?: TriageBatchResponse };
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const result = body?.result;
  if (!result || !result.jdCriteria || !Array.isArray(result.top25)) {
    return Response.json(
      { error: 'Missing triage batch results for Excel export.' },
      { status: 400 }
    );
  }

  try {
    const buffer = await buildConsolidatedWorkbookBuffer(result);
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition':
          'attachment; filename="JD_vs_Candidate_Triage_Consolidated.xlsx"',
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to generate Excel workbook.';
    return Response.json({ error: message }, { status: 500 });
  }
}
