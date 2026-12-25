export type Theme = 'light' | 'dark' | 'auto'

export interface AccountState {
    username: string | null
    status: 'signed-out' | 'signed-in' | 'unverified' | 'expired'
    lastLogin: string | null
    message: string
}

export interface LoginInput {
    username: string;
    password: string
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

export interface AccountAPI {
    getState(): Promise<Result<AccountState>>

    onChanged(callback: (state: AccountState) => void): () => void

    login(input: LoginInput): Promise<Result<AccountState>>

    verify(): Promise<Result<AccountState>>

    logout(): Promise<Result<AccountState>>

    getTheme(): Promise<Result<Theme | null>>

    onThemeChanged(callback: (theme: Theme) => void): () => void

    setTheme(theme: Theme): Promise<Result<Theme>>
}
