/** Plain-text notes fans sign (silently) for off-chain writes; the server checks the same text. */
export const postNote = (address: string, room: string, text: string, replyTo: string, at: number) => `Terrace chat\n${address}\n${room}\n${replyTo}\n${at}\n${text}`;
export const backNote = (address: string, message: string, at: number) => `Terrace back\n${address}\n${message}\n${at}`;
export const followNote = (address: string, who: string, on: boolean, at: number) => `Terrace follow\n${address}\n${who}\n${on ? 1 : 0}\n${at}`;
