export async function GET() {
  return Response.json({ error: "Account linking is disabled." }, { status: 403 });
}
