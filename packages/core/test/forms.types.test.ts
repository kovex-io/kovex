import { Type as t } from 'typebox'
import { Kovex } from '../src/app/app.ts'
import { route } from '../src/routing/spec.ts'
import { fileField, type UploadedFile } from '../src/plugins/forms/index.ts'

// Type-level test: `pnpm typecheck` is the assertion.
const avatarSpec = route({ body: t.Object({ avatar: fileField(), caption: t.String() }) })

function aFileFieldIsAnUploadedFile(app: Kovex): void {
  app.post('/avatar', avatarSpec, (ctx) => {
    const avatar: UploadedFile = ctx.body.avatar
    const data: Buffer = ctx.body.avatar.data
    const size: number = avatar.size
    // @ts-expect-error: filename is text, not a number
    const wrong: number = avatar.filename
    return { size, bytes: data.length, wrong }
  })
}

export { aFileFieldIsAnUploadedFile }
