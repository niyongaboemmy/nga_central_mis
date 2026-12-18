import { getDeviceId } from "../vendor/nga-activity";
import axios, {
  AxiosInstance,
  AxiosResponse,
  AxiosError,
  InternalAxiosRequestConfig,
} from "axios";

// Simple toast store for use in API interceptor
class ToastStore {
  private static instance: {
    showToast?: (message: string, type?: any) => void;
  } = {};

  static setShowToast(fn: (message: string, type?: any) => void) {
    this.instance.showToast = fn;
  }

  static getShowToast() {
    return this.instance.showToast;
  }
}

// The API this build talks to. It comes from VITE_API_BASE_URL, which the
// deploy workflow sets for production builds and frontend/.env sets for local
// ones. The fallback used to be a hostname that no longer resolves, so a build
// that lost the variable failed as a pile of network errors pointing nowhere;
// falling back to the local API instead keeps that failure on this machine and
// readable. A production build reaching this line is misconfigured - say so.
const configuredApiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "").trim();

if (!configuredApiBaseUrl && !import.meta.env.DEV) {
  console.error(
    "VITE_API_BASE_URL is not set in this build - falling back to " +
      "http://localhost:5001, which will not work outside a developer machine.",
  );
}

export const API_BASE_URL = configuredApiBaseUrl || "http://localhost:5001";

// Create axios instance with default config
const api: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: {
    "Content-Type": "application/json",
  },
  withCredentials: true,
});

// Request interceptor to add auth token
api.interceptors.request.use(
  (config: InternalAxiosRequestConfig): InternalAxiosRequestConfig => {
    const token = localStorage.getItem("token");
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    // The shared device id, so sign-in attempts and SSO launches are tied to the device
    // in Usage & Monitoring (the .amashuri.com cookie covers production; this covers dev).
    const did = getDeviceId();
    if (did && config.headers) config.headers["X-NGA-Device"] = did;
    return config;
  },
  (error: AxiosError): Promise<AxiosError> => {
    return Promise.reject(error);
  },
);

// Response interceptor for error handling
api.interceptors.response.use(
  (response: AxiosResponse): AxiosResponse => {
    return response;
  },
  (error: AxiosError): Promise<AxiosError> => {
    const showToast = ToastStore.getShowToast();

    if (error.response?.status === 401) {
      // Only redirect if we have a token (meaning user was logged in)
      const token = localStorage.getItem("token");
      if (
        token &&
        !error.config?.url?.includes("/auth/login") &&
        !error.config?.url?.includes("/auth/verify-otp") &&
        !error.config?.url?.includes("/auth/switch-school")
      ) {
        // Token expired or invalid - redirect to login
        localStorage.removeItem("token");
        // Except on the NGA desktop app's sign-in pages (/desktop/*): they
        // show their own sign-in form, and leaving them would lose the app's
        // pending sign-in (the person then had to start Google over).
        if (!window.location.pathname.startsWith("/desktop/")) {
          window.location.href = "/";
        }
      }
    } else if (error.response?.status === 403 && isSchoolUnavailable(error)) {
      // The school this session belongs to is pending or suspended (multi-tenancy):
      // the whole app is closed for it, not this one action.
      const code = (error.response?.data as { code?: string } | undefined)?.code;
      if (!window.location.pathname.startsWith("/onboarding")) {
        window.location.href = code === "TENANT_PENDING" ? "/onboarding" : "/onboarding?status=suspended";
      }
    } else if (error.response?.status === 403) {
      // An AI feature refused by the school AI policy (code AI_DISABLED, backend
      // services/ai/policy.ts) or the AI Tutor switch says why, e.g. "AI is turned off
      // for the school." -- not that the person lacks permission.
      const body = error.response?.data as { code?: string; message?: string } | undefined;
      const aiRefusal = body?.code === "AI_DISABLED" || body?.code === "TUTOR_OFF";
      // "Open in my AI" refusals (AI_HANDOFF_*) are shown inline by HandoffControl.
      const handoffRefusal = typeof body?.code === "string" && body.code.startsWith("AI_HANDOFF_");
      // "Sign in as this user": something a visitor may not do in someone else's name
      // (the server says what); its own dialog reports a refused start.
      const actingRefusal = body?.code === "IMPERSONATION_BLOCKED";
      const loginAsCall = (error.config?.url ?? "").includes("/auth/impersonation");
      if (showToast && !handoffRefusal && !loginAsCall) {
        showToast(
          (aiRefusal || actingRefusal) && body?.message ? body.message : "You don't have permission to access this resource",
          aiRefusal || actingRefusal ? "warning" : "error",
        );
      }
    }
    return Promise.reject(error);
  },
);

/** 403 TENANT_PENDING / TENANT_SUSPENDED on a signed-in call (not the sign-in form itself). */
function isSchoolUnavailable(error: AxiosError): boolean {
  const code = (error.response?.data as { code?: string } | undefined)?.code;
  if (code !== "TENANT_PENDING" && code !== "TENANT_SUSPENDED") return false;
  const url = error.config?.url ?? "";
  return !url.includes("/auth/login") && !url.includes("/auth/google") && !url.includes("/auth/forgot-password");
}

// Export toast store for use in App.tsx
export { ToastStore };

// API methods wrapper for common operations
export const apiService = {
  get: <T = any>(url: string, config?: any): Promise<AxiosResponse<T>> =>
    api.get(url, config),
  post: <T = any>(
    url: string,
    data?: any,
    config?: any,
  ): Promise<AxiosResponse<T>> => api.post(url, data, config),
  put: <T = any>(
    url: string,
    data?: any,
    config?: any,
  ): Promise<AxiosResponse<T>> => api.put(url, data, config),
  delete: <T = any>(url: string, config?: any): Promise<AxiosResponse<T>> =>
    api.delete(url, config),
  patch: <T = any>(
    url: string,
    data?: any,
    config?: any,
  ): Promise<AxiosResponse<T>> => api.patch(url, data, config),
};

export default api;
