import { FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';
import { 
  getBackendStatus, 
  createSession, 
  executeCommand, 
  getSession, 
  snapshotSession, 
  closeSession 
} from './sandboxAdapter.ts';
import { generateProjectManifest } from './workspaceManifest.ts';

// Initialize server-side Gemini client
function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

const terminalBackendStatusDeclaration: FunctionDeclaration = {
  name: 'terminal_backend_status',
  description: 'Inspect the execution environment and verify whether the Cloud Run Sandbox backend is ready and isolated.',
  parameters: {
    type: Type.OBJECT,
    properties: {},
    required: []
  }
};

const terminalSessionCreateDeclaration: FunctionDeclaration = {
  name: 'terminal_session_create',
  description: 'Create an authorized sandbox session for executing commands in an isolated Linux environment.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      projectId: { type: Type.STRING, description: 'Project ID scoped to this task' },
      taskId: { type: Type.STRING, description: 'Task ID for tracking' },
      operatorIdentity: { type: Type.STRING, description: 'Identity of the caller, e.g. gemini-chief-engineer' }
    },
    required: ['operatorIdentity']
  }
};

const terminalCommandExecuteDeclaration: FunctionDeclaration = {
  name: 'terminal_command_execute',
  description: 'Execute a verified command inside an authorized sandbox session. Returns exact stdout, stderr, and exit code.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      sessionId: { type: Type.STRING, description: 'Active session ID' },
      command: { type: Type.STRING, description: 'Linux command to execute, e.g. npm ci, npx tsc --noEmit, npm test' }
    },
    required: ['sessionId', 'command']
  }
};

const terminalSessionStatusDeclaration: FunctionDeclaration = {
  name: 'terminal_session_status',
  description: 'Get the current status, working directory, and execution history of a sandbox session.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      sessionId: { type: Type.STRING, description: 'Session ID to query' }
    },
    required: ['sessionId']
  }
};

const terminalSessionSnapshotDeclaration: FunctionDeclaration = {
  name: 'terminal_session_snapshot',
  description: 'Create a persistent snapshot reference of the current sandbox workspace.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      sessionId: { type: Type.STRING, description: 'Session ID to snapshot' }
    },
    required: ['sessionId']
  }
};

const terminalSessionCloseDeclaration: FunctionDeclaration = {
  name: 'terminal_session_close',
  description: 'Safely terminate and release an authorized sandbox session.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      sessionId: { type: Type.STRING, description: 'Session ID to close' }
    },
    required: ['sessionId']
  }
};

const terminalWorkspaceManifestDeclaration: FunctionDeclaration = {
  name: 'terminal_workspace_manifest',
  description: 'Obtain the cryptographically verified SHA-256 manifest of the project source files.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      projectId: { type: Type.STRING, description: 'Project ID, default super-collective' }
    },
    required: []
  }
};

const TERMINAL_TOOLS = [
  {
    functionDeclarations: [
      terminalBackendStatusDeclaration,
      terminalWorkspaceManifestDeclaration,
      terminalSessionCreateDeclaration,
      terminalCommandExecuteDeclaration,
      terminalSessionStatusDeclaration,
      terminalSessionSnapshotDeclaration,
      terminalSessionCloseDeclaration
    ]
  }
];

export interface ChiefEngineerInteractionResponse {
  reply: string;
  toolInvocations: Array<{
    name: string;
    args: any;
    result: any;
  }>;
}

/**
 * Handle a request to the Gemini Chief Engineer.
 */
export async function runChiefEngineer(prompt: string, activeSessionId?: string): Promise<ChiefEngineerInteractionResponse> {
  const toolInvocations: Array<{ name: string; args: any; result: any }> = [];

  // Execute terminal_backend_status as step 1
  const backendStatus = await getBackendStatus();
  toolInvocations.push({
    name: 'terminal_backend_status',
    args: {},
    result: backendStatus
  });

  const ai = getGenAIClient();

  // If no Gemini API key or backend is unavailable
  if (!ai) {
    let reply = `[Gemini Chief Engineer Assessment]\n`;
    reply += `Tool Invoked: terminal.backend.status\n`;
    reply += `Backend Status: ${backendStatus.status}\n\n`;
    reply += `Diagnostic Findings:\n`;
    reply += `- Host Environment: ${backendStatus.reconnaissance.environmentName} (${backendStatus.reconnaissance.osRelease})\n`;
    reply += `- Kernel: ${backendStatus.reconnaissance.kernelVersion}\n`;
    reply += `- Node.js: ${backendStatus.reconnaissance.nodeVersion} | npm: ${backendStatus.reconnaissance.npmVersion}\n`;
    reply += `- Sandbox Launcher Found: ${backendStatus.reconnaissance.sandboxLauncherFound ? 'YES' : 'NO'}\n`;
    reply += `- Isolation Enforced: Host-shell fallback is strictly prohibited.\n\n`;

    if (backendStatus.status === 'BACKEND_UNAVAILABLE') {
      reply += `Execution Policy Decision:\n`;
      reply += `The Cloud Run Sandbox backend is not enabled in this container (${backendStatus.reconnaissance.executionTargetLabel}), and no remote sandbox worker URL is configured. In compliance with security requirements, the Chief Engineer will NOT execute un-isolated host shell commands or fabricate simulated exit codes.\n\n`;
      reply += `To enable command execution (npm ci, tsc, build, test), deploy the provided Cloud Run Gen2 service with --sandbox-launcher or register a verified remote worker URL.`;
    } else if (backendStatus.status === 'LAUNCHER_DETECTED_UNVERIFIED') {
      reply += `Execution Policy Decision:\n`;
      reply += `Sandbox launcher detected, but no live sandbox session has been created and verified yet. Create and verify a sandbox session before running commands.`;
    } else {
      reply += `Verified Cloud Run Sandbox backend is active (${backendStatus.verifiedSandboxSessionId}). Connected to ${backendStatus.workerIdentity}. Ready to execute project tasks.`;
    }

    return {
      reply,
      toolInvocations
    };
  }

  try {
    const systemInstruction = `You are the Super Collective Gemini Chief Engineer.
You have access to a real authorized execution infrastructure via typed terminal tools.
CRITICAL INVARIANTS:
1. Always evaluate 'terminal_backend_status' first.
2. If the backend reports 'BACKEND_UNAVAILABLE', YOU MUST NEVER fabricate shell output, mock successful exit codes, or pretend commands ran. State the exact diagnostic results, explain why host shell execution is rejected to enforce isolation, and present the Cloud Run worker deployment configuration.
3. If the backend is ready, use 'terminal_session_create' and 'terminal_command_execute' to run real commands. Report exact output and exit codes.
4. Always act with complete technical precision. No exaggeration, no theater code, no fake shell output.`;

    const contents = [
      {
        role: 'user',
        parts: [
          { text: `${prompt}${activeSessionId ? ` (Current active session ID: ${activeSessionId})` : ''}` },
          { 
            text: `Initial Backend Status check result: ${JSON.stringify(backendStatus)}`
          }
        ]
      }
    ];

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
        tools: TERMINAL_TOOLS
      }
    });

    const functionCalls = response.functionCalls;
    if (functionCalls && functionCalls.length > 0) {
      for (const call of functionCalls) {
        let result: any;
        const callName = call.name || 'unknown';
        const callArgs = (call.args || {}) as Record<string, any>;

        if (callName === 'terminal_backend_status') {
          result = backendStatus;
        } else if (callName === 'terminal_workspace_manifest') {
          result = generateProjectManifest(process.cwd(), (callArgs.projectId as string) || 'super-collective');
        } else if (callName === 'terminal_session_create') {
          result = await createSession({
            projectId: callArgs.projectId as string,
            taskId: callArgs.taskId as string,
            operatorIdentity: 'gemini-chief-engineer',
            controlMode: 'agent-controlled'
          });
        } else if (callName === 'terminal_command_execute') {
          result = await executeCommand({
            sessionId: callArgs.sessionId as string,
            command: callArgs.command as string,
            actor: 'agent'
          });
        } else if (callName === 'terminal_session_status') {
          result = getSession(callArgs.sessionId as string) || { error: 'Session not found' };
        } else if (callName === 'terminal_session_snapshot') {
          result = await snapshotSession(callArgs.sessionId as string);
        } else if (callName === 'terminal_session_close') {
          result = await closeSession(callArgs.sessionId as string);
        }

        toolInvocations.push({
          name: callName,
          args: callArgs,
          result
        });
      }
    }

    return {
      reply: response.text || 'Chief Engineer completed assessment.',
      toolInvocations
    };
  } catch (err: any) {
    // If Gemini API fails (e.g., PERMISSION_DENIED due to no key in dev container), return precise diagnostic output
    return {
      reply: `Gemini Chief Engineer Execution Report:\nBackend Status: ${backendStatus.status}\nMessage: ${backendStatus.message}\nNote: Gemini API returned: ${err.message}. To configure a live key, check the Settings > Secrets panel.`,
      toolInvocations
    };
  }
}
