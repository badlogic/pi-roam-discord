// A Discord attachment's bytes as the server downloads them (bounded), and a file name safe on every machine. Plain
// code: no host's API.

/** `url`'s bytes, at most `max` (a larger file is refused); `signal` ends the download. */
export async function download(url: string, max: number, signal?: AbortSignal): Promise<Uint8Array> {
	const response = await fetch(url, signal === undefined ? {} : { signal });
	if (!response.ok || response.body === null) throw new Error(`the download failed (${response.status})`);
	if (Number(response.headers.get("content-length") ?? "0") > max) throw new Error("too large to download");
	const parts: Uint8Array[] = [];
	let size = 0;
	for await (const part of response.body) {
		size += part.length;
		if (size > max) throw new Error("too large to download");
		parts.push(part);
	}
	return Buffer.concat(parts);
}

/** `name` as a file name anywhere: letters, digits, dots, dashes and underscores, at most 100 characters. */
export function safeName(name: string): string {
	const safe = name
		.replace(/[^A-Za-z0-9._-]+/g, "_")
		.replace(/^\.+/, "_")
		.slice(-100);
	return safe === "" ? "file" : safe;
}
