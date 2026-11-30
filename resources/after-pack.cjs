const {chmod} = require('node:fs/promises')
const {join} = require('node:path')

module.exports = async ({electronPlatformName, appOutDir, packager}) => {
    if (electronPlatformName !== 'darwin') return
    const bundle = `${packager.appInfo.productFilename}.app`
    await chmod(join(appOutDir, bundle, 'Contents', 'Resources', 'bin', 'fdunav'), 0o755)
}
