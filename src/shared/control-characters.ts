// ASCII control characters, with DEL and line breaks handled per field.
export const c0Control = /[^\x20-\uffff]/
export const asciiControl = /[^\x20-\x7e\x80-\uffff]/
export const textControl = /[^\t\n\r\x20-\x7e\x80-\uffff]/
export const headerBreak = /[\r\n\0]/
export const unsafeFileCharacter = /[^\x20-\uffff]|[\/\\]/
