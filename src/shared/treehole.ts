export interface ForumFloor {
    id: number
    author: string
    text: string
    created: string
    number: number
    quote: { author: string; text: string } | null
}

export interface ForumPost {
    id: number
    created: string
    tags: string[]
    views: number
    replies: number
    first: ForumFloor | null
    last: ForumFloor | null
}

export interface ForumPage<T, C> {
    items: T[]
    next: C | null
}
