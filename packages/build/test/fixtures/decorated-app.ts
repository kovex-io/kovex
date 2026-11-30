import { Kovex, Controller, Get, createLogger } from '../../../core/src/index.ts'

// Decorators are not erasable syntax, so Node's own type stripping cannot load this file: a loader must compile it.
@Controller('/hello')
class HelloController {
  @Get('/')
  greet() {
    return { message: 'Hello World' }
  }
}

const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
app.controllers([HelloController])

export default app
