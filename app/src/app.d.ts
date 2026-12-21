// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	interface ImportMetaEnv {
		/** The sync worker's URL, set at build time; unset or empty leaves sync out. */
		readonly PUBLIC_SYNC_URL?: string;
		/** tldraw's license key, set at build time for the hosts it lists; unset in development. */
		readonly PUBLIC_TLDRAW_LICENSE_KEY?: string;
	}
}

export {};
