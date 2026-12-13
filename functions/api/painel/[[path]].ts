// API do /painel, só leitura. O conteúdo é enviado pelo `./ct publicar` da Central Comprei Testei:
//   produtos/<nn-slug>.json  nome, legendas prontas e caminhos do vídeo e da capa
//   videos/<nn-slug>.mp4     vídeo final
//   capas/<nn-slug>.jpg      frame da capa
interface Env {
	PAINEL: R2Bucket;
}

const ARQUIVO = /^(videos|capas)\/[a-z0-9-]+\.(mp4|jpg)$/;

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
	const key = ([] as string[]).concat(params.path ?? []).join('/');
	if (key === 'produtos') return listar(env.PAINEL);
	if (!ARQUIVO.test(key)) return new Response('Não encontrado.', { status: 404 });

	// Pedaços (Range) são obrigatórios para o vídeo tocar no iPhone.
	const range = request.headers.has('If-Range') ? undefined : request.headers;
	let object: R2ObjectBody | null;
	try {
		object = await env.PAINEL.get(key, { range });
	} catch (error) {
		if (error instanceof Error && error.message.endsWith('(10039)')) {
			const head = await env.PAINEL.head(key);
			if (!head) return new Response('Não encontrado.', { status: 404 });
			return new Response('Trecho inválido.', { status: 416, headers: { 'Content-Range': `bytes */${head.size}` } });
		}
		throw error;
	}
	if (!object) return new Response('Não encontrado.', { status: 404 });

	const headers = new Headers();
	object.writeHttpMetadata(headers);
	headers.set('etag', object.httpEtag);
	headers.set('Accept-Ranges', 'bytes');
	// 1 hora: um vídeo refeito e publicado de novo usa o mesmo caminho.
	headers.set('Cache-Control', 'public, max-age=3600');

	const parte = object.range;
	if (parte && 'offset' in parte && typeof parte.offset === 'number' && typeof parte.length === 'number'
		&& parte.length > 0 && parte.length < object.size) {
		headers.set('Content-Range', `bytes ${parte.offset}-${parte.offset + parte.length - 1}/${object.size}`);
		return new Response(object.body, { status: 206, headers });
	}
	return new Response(object.body, { headers });
};

async function listar(bucket: R2Bucket): Promise<Response> {
	// shortcut: lê só a primeira página (1000 produtos); paginar com `cursor` se um dia passar disso.
	const { objects } = await bucket.list({ prefix: 'produtos/' });
	const lidos = await Promise.all(objects.map(async (o) => (await bucket.get(o.key))?.json<{ n: number }>()));
	const produtos = lidos.filter((p) => p != null).sort((a, b) => b.n - a.n);
	return Response.json({ produtos }, { headers: { 'Cache-Control': 'no-store' } });
}
