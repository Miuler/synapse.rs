// El icono que acompaña al título según el tipo; solo se ve, el título no cambia
const ICONS: Record<string, string> = { issue: '🪲', task: '📋', tarea: '📋', change: '🎯', cambio: '🎯' };

export const typeIcon = (type: string | undefined): string | undefined => ICONS[type?.trim().toLowerCase() ?? ''];
