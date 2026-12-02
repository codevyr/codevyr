// Default queries for the application

export const DEFAULT_QUERY = `context hide(
    package("builtin") or package("fmt") or package("context") or
    package("os") or package("log") or package("runtime") or
    package("internal") or package("ioutil") or package("golang") or
    package("k8s.io/klog")
)

/*
 * A context line holds for every statement of the query, wherever it stands.
 * Each statement below names its own project.
 *
 * The first query requests:
 *   1. A function called "main"
 *   2. A function called "Run", which is a member of the "cli" module
 *   3. All functions called by "Run"
 *
 * Press Ctrl+Enter to execute the query.
 */

project("kubernetes") "main" {
    "cli.Run" {}
}

project("kueue") "main" {
    "NewTokenBucketRateLimiter"
}

`;
