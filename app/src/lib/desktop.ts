/** True inside the Tauri desktop shell. */
export const isDesktop = (): boolean => '__TAURI_INTERNALS__' in window;

/** Loaded on demand, so the browser bundle never carries the plugin. */
const plugin = () => import('@tauri-apps/plugin-autostart');

export const startAtLogin = {
	async get(): Promise<boolean> {
		return (await plugin()).isEnabled();
	},
	async set(on: boolean): Promise<void> {
		const p = await plugin();
		await (on ? p.enable() : p.disable());
	}
};

export const updates = {
	/** The installed app's version. */
	async version(): Promise<string> {
		return (await import('@tauri-apps/api/app')).getVersion();
	},
	/** Checks now. False when up to date; with an update, installs it and the app restarts. */
	async now(): Promise<boolean> {
		return (await import('@tauri-apps/api/core')).invoke<boolean>('update_now');
	}
};
