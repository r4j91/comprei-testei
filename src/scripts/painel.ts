import { getPinHash, hashPin } from '../lib/gerar-storage';

type Produto = {
	n: number;
	slug: string;
	nome: string;
	video: string;
	capa: string;
	posts: Record<string, string>;
};

const API = '/api/painel/';
const CANAIS: [id: string, rotulo: string][] = [
	['wa', 'WhatsApp grupos'],
	['wacanal', 'WhatsApp canal'],
	['tg', 'Telegram'],
	['ig', 'Instagram'],
	['shopee_video', 'Shopee Vídeo'],
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const clonar = <T extends HTMLElement>(id: string) =>
	$<HTMLTemplateElement>(id).content.firstElementChild!.cloneNode(true) as T;

// Vídeo já baixado: o segundo toque em Compartilhar não espera o download de novo.
const baixados = new Map<string, File>();

function mostrarApp(): void {
	$('view-unlock').hidden = true;
	$('view-app').hidden = false;
	void carregar();
}

async function carregar(): Promise<void> {
	const aviso = $('aviso');
	try {
		const resposta = await fetch(`${API}produtos`, { cache: 'no-store' });
		if (!resposta.ok) throw new Error(String(resposta.status));
		const { produtos } = (await resposta.json()) as { produtos: Produto[] };
		$('lista').replaceChildren(...produtos.map((produto, i) => cartao(produto, i === 0)));
		aviso.textContent = 'Nenhum produto publicado ainda.';
		aviso.hidden = produtos.length > 0;
	} catch {
		aviso.textContent = 'Não deu para carregar os produtos. Confere a internet e abre de novo.';
		aviso.hidden = false;
	}
}

function cartao(produto: Produto, aberto: boolean): HTMLElement {
	const el = clonar<HTMLDetailsElement>('tpl-produto');
	const parte = <T extends HTMLElement>(nome: string) => el.querySelector<T>(`[data-${nome}]`)!;
	const status = (texto: string) => (parte('status').textContent = texto);
	let canal = CANAIS.find(([id]) => produto.posts[id])?.[0] ?? 'wa';

	el.open = aberto;
	parte<HTMLImageElement>('capa').src = API + produto.capa;
	parte('nome').textContent = produto.nome;
	parte<HTMLVideoElement>('video').poster = API + produto.capa;
	parte<HTMLVideoElement>('video').src = API + produto.video;
	parte<HTMLAnchorElement>('baixar').href = API + produto.video;
	parte<HTMLAnchorElement>('baixar').download = `${produto.slug}.mp4`;

	const botoes = CANAIS.filter(([id]) => produto.posts[id]).map(([id, rotulo]) => {
		const botao = clonar<HTMLButtonElement>('tpl-canal');
		botao.textContent = rotulo;
		botao.addEventListener('click', () => escolher(id));
		return [id, botao] as const;
	});
	function escolher(id: string): void {
		canal = id;
		for (const [outro, botao] of botoes) botao.setAttribute('aria-pressed', String(outro === id));
		parte('legenda').textContent = produto.posts[id];
		status('');
	}
	parte('canais').append(...botoes.map(([, botao]) => botao));
	escolher(canal);

	parte('copiar').addEventListener('click', async () => {
		status((await copiar(produto.posts[canal])) ? 'Legenda copiada!' : 'Não deu para copiar. Segura o dedo no texto e copia.');
	});
	parte<HTMLButtonElement>('compartilhar').addEventListener('click', async (evento) => {
		const botao = evento.currentTarget as HTMLButtonElement;
		botao.disabled = true;
		status(await compartilhar(produto, produto.posts[canal], status));
		botao.disabled = false;
	});
	return el;
}

async function copiar(texto: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(texto);
		return true;
	} catch {
		return false;
	}
}

/** Abre a folha de compartilhar do celular com o vídeo e a legenda. Devolve o recado para a pessoa. */
async function compartilhar(produto: Produto, legenda: string, status: (texto: string) => void): Promise<string> {
	// O WhatsApp do iPhone às vezes descarta o texto que vem junto do vídeo: a legenda vai também para a área de transferência.
	const copiada = await copiar(legenda);
	const colar = copiada ? ' A legenda já está copiada: se não aparecer junto, é só colar.' : '';
	const semCompartilhar = `Este navegador não compartilha vídeo. Toque em Baixar vídeo e envie pelo WhatsApp.${colar}`;
	if (!navigator.canShare) return semCompartilhar; // nem baixa os 15 MB à toa

	let arquivo = baixados.get(produto.video);
	if (!arquivo) {
		status('Baixando o vídeo…');
		try {
			const resposta = await fetch(API + produto.video);
			if (!resposta.ok) throw new Error(String(resposta.status));
			arquivo = new File([await resposta.blob()], `${produto.slug}.mp4`, { type: 'video/mp4' });
			baixados.set(produto.video, arquivo);
		} catch {
			return 'Não deu para baixar o vídeo. Confere a internet e tenta de novo.';
		}
	}

	if (!navigator.canShare({ files: [arquivo] })) return semCompartilhar;
	try {
		await navigator.share({ files: [arquivo], text: legenda });
		return `Pronto!${colar}`;
	} catch (erro) {
		const nome = erro instanceof Error ? erro.name : '';
		if (nome === 'AbortError') return '';
		// O download demorou e o navegador esqueceu o toque: o vídeo já está guardado, o próximo toque abre na hora.
		if (nome === 'NotAllowedError') return 'Vídeo pronto. Toque em Compartilhar vídeo de novo.';
		return `Não deu para compartilhar. Toque em Baixar vídeo e envie pelo WhatsApp.${colar}`;
	}
}

const LIBERADO = 'ct.painel.liberado';

/**
 * Vale a senha guardada neste aparelho ou qualquer uma que já tenha configurações salvas pelo /gerar.
 * Não usa o `unlock` do /gerar: ele grava a primeira senha digitada no aparelho, e um erro de digitação
 * ou uma senha antiga de teste trancava o painel com "Senha incorreta" para a senha certa.
 */
async function conferir(senha: string): Promise<string | null> {
	if (senha.trim().length < 4) return 'A senha precisa de pelo menos 4 caracteres.';
	const hash = await hashPin(senha);
	if (hash === getPinHash()) return null;
	try {
		const resposta = await fetch(`/api/settings?pinHash=${hash}`, { cache: 'no-store' });
		if (resposta.status === 200) return null;
		if (resposta.status === 204) return 'Senha incorreta. É a mesma do Montar o textinho.';
	} catch {
		// cai no recado de baixo
	}
	return 'Não deu para conferir a senha. Confere a internet e tenta de novo.';
}

$<HTMLFormElement>('form-unlock').addEventListener('submit', async (evento) => {
	evento.preventDefault();
	const erro = await conferir($<HTMLInputElement>('unlock-pin').value);
	$('unlock-error').textContent = erro ?? '';
	$('unlock-error').hidden = !erro;
	if (erro) return;
	sessionStorage.setItem(LIBERADO, '1');
	mostrarApp();
});

if (sessionStorage.getItem(LIBERADO)) mostrarApp();
else $<HTMLInputElement>('unlock-pin').focus();
