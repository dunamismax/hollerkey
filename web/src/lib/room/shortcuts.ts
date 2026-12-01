// The keys a room page answers (P3.4's settings list them, P3.5 the rest). None
// of them acts while the person types in a field.
export const SHORTCUTS: readonly { keys: string; text: string }[] = [
	{ keys: 'Space or V, held', text: 'Talk on a Walkie-Talkie channel' },
	{ keys: 'M', text: 'Mute or unmute your microphone in a call or a meeting' },
	{ keys: 'D', text: 'Deafen: hear nobody, and send nothing' },
	{ keys: 'H', text: 'Raise or lower your hand' },
	{ keys: 'I', text: 'Open or close Invite' },
	{ keys: 'Escape', text: 'Close a sheet, and go back to what opened it' }
];
