// Default queries for the application

export const DEFAULT_QUERY = `context hide(
    package("builtin") or package("fmt") or package("context") or
    package("os") or package("log") or package("runtime") or
    package("internal") or package("ioutil") or package("golang") or
    package("k8s.io/klog")
)

/*
 * A context line holds for every statement of its block, wherever it stands:
 * at the top level the whole query, in braces the statements of the braces.
 * A word on a statement acts on that statement only, so each statement below
 * names its own project, and a context line in its braces holds the project
 * for everything below it.
 *
 * The first query requests:
 *   1. A function called "main"
 *   2. A function called "Run", which is a member of the "cli" module
 *   3. All functions called by "Run"
 *
 * Press Ctrl+Enter to execute the query.
 */

project("kubernetes") "main" {
    context project("kubernetes")
    "cli.Run" {}
}

project("kueue") "main" {
    context project("kueue")
    "NewTokenBucketRateLimiter"
}

`;
