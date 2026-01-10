import { GoogleGenerativeAI, GenerativeModel } from "@google/generative-ai";
import { Document } from "@langchain/core/documents";

// Constants for configuration
const MODEL_NAME_FLASH = "gemini-1.5-flash"; // Changed from 2.5 to 1.5-flash as 2.5 is not standard.
const MODEL_NAME_EMBEDDING = "text-embedding-004";
const DEFAULT_MAX_RETRIES = 3; // Reduced from 6 to 3 for faster failure feedback, 6 is a bit high.
const INITIAL_RETRY_DELAY = 1000;
const MAX_CONTEXT_CHARS = 50000; // Increased from 10000 to 50000 as Gemini Flash has a large context window.

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is not defined.");
}

const genAI = new GoogleGenerativeAI(apiKey);
const model = genAI.getGenerativeModel({ model: MODEL_NAME_FLASH });

async function retryOperation<T>(operation: () => Promise<T>, maxRetries: number = DEFAULT_MAX_RETRIES): Promise<T | null> {
    let attempt = 0;
    while (attempt < maxRetries) {
        try {
            return await operation();
        } catch (error: any) {
            if (error.status === 429) {
                const waitTime = Math.pow(2, attempt) * INITIAL_RETRY_DELAY;
                console.warn(`Rate limit hit. Retrying in ${waitTime / 1000} seconds...`);
                await new Promise(resolve => setTimeout(resolve, waitTime));
                attempt++;
            } else {
                console.error("Error in Gemini operation:", error);
                throw error;
            }
        }
    }
    return null;
}

export const generateAiSummariseCommit = async (diff: string): Promise<string> => {
    try {
        const responseText = await retryOperation(async () => {
            const response = await model.generateContent([{
                text: `You are an expert programmer, and you are trying to summarize a git diff.
Reminders about the git diff format:
For every file, there are a few metadata lines, like (for example):

diff --git a/lib/index.js b/lib/index.js
index aadf691..bfef603 100644
--- a/lib/index.js
+++ b/lib/index.js

This means that lib/index.js was modified in this commit. Note that this is only an example.
Then there is a specifier of the lines that were modified.
A line starting with + means it was added.
A line that starting with - means that line was deleted.
A line that starts with neither + nor - is code given for context and better understanding.
It is not part of the diff.
[...]
EXAMPLE SUMMARY COMMENTS:

* Raised the amount of returned recordings from 10 to 100 [packages/server/recordings_api.ts], [packages/server/constants.ts]
* Fixed a typo in the GitHub action name [.github/workflows/gpt-commit-summarizer.yml]
* Moved the octokit initialization to a separate file [src/octokit.ts], [src/index.ts]
* Added an OpenAI API for completions [packages/utils/apis/openai.ts]
* Lowered numeric tolerance for test files

Most commits will have fewer comments than this example list.
The last comment does not include the file names,
because there were more than two relevant files in the hypothetical commit.
Do not include parts of the example in your summary.
It is given only as an example of appropriate comments.

Please summarize the following diff file: \n\n${diff}`
            }]);
            return response.response.text();
        });

        return responseText ?? "Error: Unable to generate commit summary due to API rate limits.";
    } catch (error) {
        console.error("Failed to generate commit summary", error);
        return "Error: Unable to generate commit summary.";
    }
};

export const summariseCode = async (doc: Document): Promise<string> => {
    // console.log(`Getting summary for`, doc.metadata.source);

    try {
        const responseText = await retryOperation(async () => {
            // Slice context to fit window safely, though Flash has ~1M tokens, keeping a sane limit avoids massive costs/latency.
            const code = doc.pageContent.slice(0, MAX_CONTEXT_CHARS);
            const response = await model.generateContent([
                'You are an intelligent senior software engineer who specializes in onboarding junior software engineers onto projects.',
                `You are onboarding a junior software engineer and explaining to them the purpose of the ${doc.metadata.source} file. Here is the code:`,
                `Here is the code: 
--- 
${code}
---
Generate a summary of no more than 100 words of the code above.`,
            ]);
            return response.response.text();
        });

        return responseText ?? "";
    } catch (error) {
        console.error(`Error fetching summary for ${doc.metadata.source}`, error);
        return "";
    }
};

export const aiGenerateEmbeddings = async (summary: string): Promise<number[]> => {
    const embeddingModel = genAI.getGenerativeModel({
        model: MODEL_NAME_EMBEDDING
    });

    try {
        const result = await embeddingModel.embedContent(summary);
        return result.embedding.values;
    } catch (error) {
        console.error("Error generating embeddings:", error);
        throw error; // Let the caller handle embedding failures as they are usually critical for RAG
    }
}
