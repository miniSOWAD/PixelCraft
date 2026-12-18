import sharp from 'sharp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return Response.json({ error: 'Please choose an image file.' }, { status: 400 });
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return Response.json({ error: 'The image is larger than the 30 MB upload limit.' }, { status: 413 });
    }

    const input = Buffer.from(await file.arrayBuffer());
    const image = sharp(input, { limitInputPixels: MAX_PIXELS, animated: false }).rotate();
    const { data, info } = await image.png().toBuffer({ resolveWithObject: true });

    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(data.byteLength),
        'Cache-Control': 'no-store',
        'X-Image-Width': String(info.width),
        'X-Image-Height': String(info.height),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The image could not be decoded.';
    return Response.json(
      { error: `This file could not be opened. ${message}` },
      { status: 422 },
    );
  }
}
