import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { imageSize, isHeic } from "@/lib/image-size";

const blank = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#fff" } });

describe("dimensions d'une image, sans décodage", () => {
  it("JPEG, PNG et WebP", async () => {
    expect(imageSize(new Uint8Array(await blank(640, 480).jpeg().toBuffer()))).toEqual({ width: 640, height: 480 });
    expect(imageSize(new Uint8Array(await blank(321, 123).png().toBuffer()))).toEqual({ width: 321, height: 123 });
    expect(imageSize(new Uint8Array(await blank(300, 200).webp().toBuffer()))).toEqual({ width: 300, height: 200 });
    expect(imageSize(new Uint8Array(await blank(300, 200).webp({ lossless: true }).toBuffer()))).toEqual({ width: 300, height: 200 });
  });

  it("JPEG avec un bloc EXIF devant les dimensions, comme une photo de téléphone", async () => {
    const buffer = await blank(4000, 3000).withExif({ IFD0: { Make: "Test", Model: "Appareil", ImageDescription: "x".repeat(40_000) } }).jpeg().toBuffer();
    expect(imageSize(new Uint8Array(buffer.subarray(0, 512 * 1024)))).toEqual({ width: 4000, height: 3000 });
  });

  it("image démesurée : dimensions connues sans la décoder", async () => {
    const buffer = await blank(9000, 9000).png({ compressionLevel: 9 }).toBuffer();
    expect(buffer.length).toBeLessThan(1_000_000);
    expect(imageSize(new Uint8Array(buffer.subarray(0, 64)))).toEqual({ width: 9000, height: 9000 });
  });

  it("autre contenu ou en-tête tronqué : inconnu, jamais d'exception", () => {
    for (const bytes of [new Uint8Array(0), new Uint8Array(40), new TextEncoder().encode("pas une image, seulement du texte assez long"), new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])]) {
      expect(imageSize(bytes)).toBeNull();
    }
  });

  it("HEIC : reconnu par son type, ou par son nom quand le navigateur ne donne pas de type", () => {
    expect(isHeic({ type: "image/heic", name: "photo" })).toBe(true);
    expect(isHeic({ type: "image/heif-sequence", name: "photo" })).toBe(true);
    expect(isHeic({ type: "", name: "IMG_0042.HEIC" })).toBe(true);
    expect(isHeic({ type: "image/jpeg", name: "IMG_0042.HEIC" })).toBe(false);
    expect(isHeic({ type: "", name: "notes.txt" })).toBe(false);
  });
});
