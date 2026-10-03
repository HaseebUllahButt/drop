function offline() { return Response.json({ detail: "This site has been taken offline." }, { status: 410 }); }
export const GET = offline;
export const POST = offline;
