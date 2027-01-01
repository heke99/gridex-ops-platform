const fs = process.getBuiltinModule('node:fs')

// A repeat run may reuse identical bytes, never replace a pinned release.
function writeImmutableOpenApi(file, bytes) {
  try {
    fs.writeFileSync(file, bytes, { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (!fs.readFileSync(file).equals(Buffer.from(bytes))) {
      throw new Error('Immutable document differs at ' + file)
    }
  }
}

module.exports = { writeImmutableOpenApi }
