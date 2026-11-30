package com.jxdinfo.hussar.practice.startup.classpath;

import java.lang.reflect.Field;
import java.net.URLClassLoader;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;

/** JDK-only bootstrap module. Facts belong to one Boot run on one thread/path. */
public final class StartupJarGateBootstrap {
    private static final ThreadLocal<Scope> CURRENT = new ThreadLocal<Scope>();
    private static final Facts PASS = new Facts(null);
    private static final Field URL_PATH;
    private static final Field JAR_FILE;
    private static final Field JAR_INDEX;
    private static final Class<?> JAR_LOADER;
    private static final boolean LAYOUT_SUPPORTED;
    private static volatile boolean urlInstalled;
    private static volatile boolean lifecycleInstalled;
    private static volatile String installationFailure;
    private static volatile int activeScopes;
    private static long completedScopes;
    private static long releasedLoaders;
    private static long builtJars;
    private static long buildNanos;
    private static long buildFailures;

    static {
        Field path = null, jar = null, index = null;
        Class<?> loader = null;
        boolean supported = false;
        try {
            if ("1.8".equals(System.getProperty("java.specification.version"))) {
                loader = Class.forName("sun.misc.URLClassPath$JarLoader", false, null);
                path = field(URLClassLoader.class, "ucp");
                jar = field(loader, "jar");
                index = field(loader, "index");
                supported = jar.getType() == JarFile.class;
            }
        } catch (ReflectiveOperationException | RuntimeException ignored) {
            // Unsupported layout/security policy means the unchanged loader remains responsible.
        }
        URL_PATH = path;
        JAR_FILE = jar;
        JAR_INDEX = index;
        JAR_LOADER = loader;
        LAYOUT_SUPPORTED = supported;
    }

    private StartupJarGateBootstrap() {}

    private static Field field(Class<?> type, String name) throws ReflectiveOperationException {
        Field value = type.getDeclaredField(name);
        value.setAccessible(true);
        return value;
    }

    private static final class Facts {
        final Set<String> packages;
        Facts(Set<String> packages) { this.packages = packages; }
    }

    private static final class Scope {
        Scope parent;
        Object path;
        final IdentityHashMap<Object, Facts> facts = new IdentityHashMap<Object, Facts>();
        String lastName;
        String lastPackage;
        boolean lastCanonical;
        long jars, buildNs, failures;
        Scope(Scope parent, Object path) { this.parent = parent; this.path = path; }
        void clear() {
            facts.clear();
            parent = null;
            path = null;
            lastName = null;
            lastPackage = null;
            lastCanonical = false;
        }
    }

    public static boolean layoutSupported() { return LAYOUT_SUPPORTED; }
    public static void urlInstalled() { urlInstalled = true; }
    public static void lifecycleInstalled() { lifecycleInstalled = true; }
    public static void installationFailed(String stage) { installationFailure = stage; }

    /** Called only at the real SpringApplication.run seam; no application accessor is invoked. */
    public static void enter() {
        Object path = null;
        if (LAYOUT_SUPPORTED && urlInstalled && lifecycleInstalled && installationFailure == null) {
            try {
                ClassLoader loader = Thread.currentThread().getContextClassLoader();
                if (loader instanceof URLClassLoader) path = URL_PATH.get(loader);
            } catch (IllegalAccessException | RuntimeException ignored) {
                // A nested unsupported loader suspends filtering instead of reusing its parent's path.
            }
        }
        // Every instrumented entry owns one frame, including an unsupported nested loader.
        CURRENT.set(new Scope(CURRENT.get(), path));
        synchronized (StartupJarGateBootstrap.class) { activeScopes++; }
    }

    /** Skip impossible packages in stable, loader-owned JARs; private JarFile mutation is outside this scope. */
    public static boolean allow(Object path, Object loader, String name) {
        if (activeScopes == 0 || installationFailure != null) return true;
        Scope scope = CURRENT.get();
        if (scope == null || scope.path != path || loader == null || loader.getClass() != JAR_LOADER) return true;
        if (scope.lastName != name) {
            scope.lastName = name;
            scope.lastCanonical = canonical(name);
            if (scope.lastCanonical) {
                int slash = name.lastIndexOf('/');
                scope.lastPackage = slash < 0 ? "" : name.substring(0, slash);
            }
        }
        if (!scope.lastCanonical) return true;
        String requestedPackage = scope.lastPackage;
        Facts facts = scope.facts.get(loader);
        if (facts == null) {
            facts = build(scope, loader);
            scope.facts.put(loader, facts);
        }
        return facts == PASS || facts.packages.contains(requestedPackage);
    }

    private static boolean canonical(String name) {
        if (name == null || !name.endsWith(".class") || name.startsWith("/") || name.startsWith("./")
                || name.contains("..") || name.contains("//") || name.contains("\\") || name.contains("/./")) return false;
        for (int i = 0; i < name.length(); i++) if (name.charAt(i) > 127) return false;
        return true;
    }

    private static Facts build(Scope scope, Object loader) {
        long started = System.nanoTime();
        try {
            if (JAR_INDEX.get(loader) != null) return PASS;
            JarFile jar = (JarFile) JAR_FILE.get(loader);
            if (jar == null || jar.getClass() != JarFile.class) return PASS;
            Set<String> packages = new HashSet<String>();
            Enumeration<JarEntry> entries = jar.entries();
            while (entries.hasMoreElements()) {
                String name = entries.nextElement().getName();
                // ZipFile.getEntry also resolves name.class to an explicit name.class/ directory entry.
                if (name.endsWith(".class/")) name = name.substring(0, name.length() - 1);
                if (name.endsWith(".class")) {
                    int slash = name.lastIndexOf('/');
                    packages.add(slash < 0 ? "" : name.substring(0, slash));
                }
            }
            scope.jars++;
            return new Facts(packages);
        } catch (IllegalAccessException | RuntimeException ignored) {
            scope.failures++;
            return PASS;
        } finally {
            scope.buildNs += System.nanoTime() - started;
        }
    }

    /** Unwind exactly this frame. Diagnostic output never replaces the application's result/exception. */
    public static void exit() {
        Scope scope = CURRENT.get();
        if (scope == null) return;
        int released = scope.facts.size();
        Scope parent = scope.parent;
        scope.clear();
        if (parent == null) CURRENT.remove(); else CURRENT.set(parent);
        synchronized (StartupJarGateBootstrap.class) {
            activeScopes--;
            completedScopes++;
            releasedLoaders += released;
            builtJars += scope.jars;
            buildNanos += scope.buildNs;
            buildFailures += scope.failures;
        }
        if (parent == null) {
            try {
                if (System.err != null) System.err.println("[HUSSAR-JAR-GATE] scope-exit jars=" + scope.jars
                        + " build-ns=" + scope.buildNs + " index-fallbacks=" + scope.failures
                        + " released=" + released + " active=" + activeScopes);
            } catch (RuntimeException ignored) {
                // Reporting is optional; original success/failure must escape unchanged.
            }
        }
    }

    /** A low-frequency acceptance readout, never a per-query timer/counter or automatic file export. */
    public static synchronized Map<String, Object> snapshot() {
        Map<String, Object> values = new LinkedHashMap<String, Object>();
        values.put("layout_supported", LAYOUT_SUPPORTED);
        values.put("url_installed", urlInstalled);
        values.put("lifecycle_installed", lifecycleInstalled);
        values.put("installation_failure", installationFailure);
        values.put("active_scopes", activeScopes);
        values.put("completed_scopes", completedScopes);
        values.put("released_loaders", releasedLoaders);
        values.put("built_jars", builtJars);
        values.put("build_nanos", buildNanos);
        values.put("build_failures", buildFailures);
        int depth = 0, held = 0;
        for (Scope scope = CURRENT.get(); scope != null; scope = scope.parent) { depth++; held += scope.facts.size(); }
        values.put("current_thread_depth", depth);
        values.put("current_thread_held_loaders", held);
        return values;
    }
}
