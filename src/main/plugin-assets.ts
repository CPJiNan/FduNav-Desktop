let resolver: (id: string, path: string) => Promise<string | null> = async () => null
const listeners = new Set<() => void | Promise<void>>()

export function setPluginAssetResolver(next: typeof resolver) {
    resolver = next
    void pluginAssetsChanged()
}
export async function pluginAssetsChanged() {
    await Promise.all([...listeners].map(listener => listener()))
}
export function onPluginAssetsChanged(listener: () => void | Promise<void>) {
    listeners.add(listener)
}
export async function requirePluginAsset(id: string, path: string) {
    const asset = await resolver(id,path)
    if (!asset) throw new Error('请先在插件设置中安装并启用对应插件。')
    return asset
}
