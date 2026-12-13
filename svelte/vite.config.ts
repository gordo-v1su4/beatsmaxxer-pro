import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv, type ViteDevServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analysisProxyConfigFromEnv, essentiaDevProxyPlugin } from './vite/essentiaDevProxy';
import { isAnalysisUploadPathEnabled } from '../api/analyze/policy';
import { accessGateConfigFromEnv } from '../api/gate/policy';
import { mediaGatewayConfigFromEnv } from '../api/_lib/mediaGateway';
import { playbackBenchmarkPlugin } from './vite/playbackBenchmark';
import { redlineSelects } from './vite/redlineSelects';
import { serveDemoMedia } from '../runtime/demoMedia';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

export default defineConfig(({ mode, command }) => {
	const isTauriBuild = Boolean(process.env.TAURI_ENV_PLATFORM || process.env.TAURI_PLATFORM);
	// Vercel/CI inject ESSENTIA_* into process.env at build time; loadEnv only reads
	// .env files. Merge so __APP_ESSENTIA_ANALYSIS_ENABLED__ matches production settings.
	const fileEnv = loadEnv(mode, repoRoot, '');
	const env: Record<string, string | undefined> = { ...fileEnv, ...process.env };
	if (command === 'serve') {
		for (const [key, value] of Object.entries(env)) {
			if (value) process.env[key] = value;
		}
	}
	const essentiaProxyConfig = analysisProxyConfigFromEnv(
		env,
		command === 'serve' ? 'development' : 'production'
	);
	const essentiaAnalysisEngine = (
		env.ESSENTIA_ANALYSIS_ENGINE ||
		env.VITE_ESSENTIA_ANALYSIS_ENGINE ||
		''
	).trim();
	// Key-free on purpose — see isAnalysisUploadPathEnabled. The credential is a
	// runtime server secret and must never gate what the browser bundle can offer.
	const essentiaEnabled = isAnalysisUploadPathEnabled(essentiaProxyConfig);

	const configureDemoMedia=(server:Pick<ViteDevServer,'middlewares'>)=>{
		server.middlewares.use((req, res, next) => {
					const pathname = (req.url ?? '').split('?')[0];
					if (!pathname.startsWith('/demo-media/')) return next();
					void serveDemoMedia(req, res, env.DEMO_MEDIA_ROOT || path.resolve(__dirname, '.artifacts/demo-media'), pathname.slice('/demo-media/'.length)).catch(error => {
						console.error('[demo-media] request failed', error instanceof Error ? error.name : 'Error');
						res.destroy();
					});
				});
	};

	return {
		// No `base` here either: SvelteKit derives it from kit.paths and overrides
		// ours. Relative asset paths (what Tauri needs) come from kit.paths.relative,
		// which is on by default.
		optimizeDeps: { include: ['@mediabunny/aac-encoder', 'onnxruntime-web/webgpu'] },
		// Permit lazy model imports inside the optional map-preparation worker.
		worker: { format: 'es' },
		plugins: [
			{ name:'public-demo-media', configureServer:configureDemoMedia, configurePreviewServer:configureDemoMedia },
			{ name:'redline-selects', configureServer:redlineSelects(__dirname), configurePreviewServer:redlineSelects(__dirname) },
			playbackBenchmarkPlugin(),
			tailwindcss(),
			// Options live in svelte.config.js — passing any here makes SvelteKit
			// ignore that file, which svelte-kit sync and svelte-check still read.
			sveltekit(),
			essentiaDevProxyPlugin(
				essentiaProxyConfig,
				accessGateConfigFromEnv(env),
				mediaGatewayConfigFromEnv(env),
			)
		],
		define: {
			'import.meta.env.BMX_DESKTOP_SENTINEL': JSON.stringify(isTauriBuild),
			__APP_ESSENTIA_ANALYSIS_ENABLED__: JSON.stringify(essentiaEnabled),
			__APP_ESSENTIA_ANALYSIS_ENGINE__: JSON.stringify(essentiaAnalysisEngine)
		},
		server: {
			port: 5174,
			strictPort: true,
			// Captures and demo media are generated outside the module graph.
			// Watching a screenshot while Windows has it locked can kill Vite.
			watch: { ignored: ['**/.artifacts/**'] },
			// Tailscale cloud: DEV_HOST=0.0.0.0. Local/Tauri: bind IPv4 explicitly
			// (default Vite can listen on ::1 only → ERR_CONNECTION_REFUSED on 127.0.0.1).
			host: env.DEV_HOST === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1',
			/*
			 * Let a Tailscale hostname reach the dev server.
			 *
			 * This is how the phone gets at a local build. WebGPU requires a secure
			 * context, so hitting the machine's Tailscale IP over plain http gives
			 * a phone `navigator.gpu === undefined` and the no-GPU panel rather
			 * than the app — the address has to be https. `tailscale serve` issues
			 * a real certificate for the machine's `*.ts.net` name and proxies to
			 * localhost, which satisfies that.
			 *
			 * Vite rejects requests whose Host header it does not recognise, so
			 * without this the `.ts.net` request is answered with "Blocked request"
			 * and never reaches the app. Dev only — `vite build` never reads it —
			 * and scoped to the one suffix rather than opening the server to any
			 * host.
			 */
			allowedHosts: ['.ts.net'],
			fs: {
				allow: ['..'],
				// Keep local recordings and the source media outside Vite's static file URLs.
				deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.artifacts/**']
			}
		},
		resolve: {
			alias: {
				$lib: path.resolve('./src/lib'),
				...(isTauriBuild
					? {}
					: {
							'@tauri-apps/api/core': path.resolve('./src/lib/platform/tauri-stubs/core.ts'),
							'@tauri-apps/api/event': path.resolve('./src/lib/platform/tauri-stubs/event.ts')
						})
			}
		},
		ssr: {
			noExternal: ['@lucide/svelte']
		},
		build: {
			// Keep large splash layers as cacheable files. Inlining them used to put
			// ~8.5 MB of PNG data in the route JavaScript, which made mobile Chrome
			// spend several seconds decoding and parsing the startup module.
			assetsInlineLimit: 4096,
			chunkSizeWarningLimit: 100_000_000,
			// No cssCodeSplit here: SvelteKit derives it from kit.output.bundleStrategy
			// and overrides whatever we set. Tauri loads svelte/build as a directory,
			// so a single inlined file was never a requirement.
			assetsDir: ''
		}
	};
});
