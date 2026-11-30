const ABSOLUTE_FORM_SCHEMES = ['http://', 'https://'] as const

/** The scheme prefix of an absolute-form request target (`http://host/path`, RFC 9112 section 3.2.2), matched in any case; undefined for any other form. */
export function absoluteFormSchemeOf(target: string): string | undefined {
  return ABSOLUTE_FORM_SCHEMES.find((prefix) => target.slice(0, prefix.length).toLowerCase() === prefix)
}
