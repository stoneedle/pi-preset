package com.jxdinfo.hussar.practice.startup.classpath;

import java.io.ByteArrayInputStream;
import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.security.ProtectionDomain;
import javassist.CannotCompileException;
import javassist.ClassClassPath;
import javassist.ClassPool;
import javassist.CtClass;
import javassist.CtMethod;
import javassist.LoaderClassPath;
import javassist.expr.ExprEditor;
import javassist.expr.MethodCall;

/** Installs two exact singular lookup call-site gates and a balanced real Boot-run scope. */
public final class StartupJarGateAgent {
    private static final String HELPER = "com.jxdinfo.hussar.practice.startup.classpath.StartupJarGateBootstrap";
    private static volatile int urlCallSites;

    private StartupJarGateAgent() {}

    public static void premain(String ignored, Instrumentation instrumentation) {
        try {
            if (StartupJarGateBootstrap.class.getClassLoader() != null
                    || !StartupJarGateBootstrap.layoutSupported()
                    || !instrumentation.isRetransformClassesSupported()) {
                report("inactive: unsupported bootstrap layout");
                return;
            }
            instrumentation.addTransformer(new Transformer(), true);
            Class<?> path = Class.forName("sun.misc.URLClassPath", false, null);
            instrumentation.retransformClasses(path);
            if (urlCallSites != 2) {
                StartupJarGateBootstrap.installationFailed("URLClassPath call-site count");
                report("inactive: URLClassPath call-site count=" + urlCallSites);
                return;
            }
            StartupJarGateBootstrap.urlInstalled();
            report("URLClassPath installed: singular-call-sites=2; original iteration retained");
        } catch (Exception | LinkageError error) {
            try { StartupJarGateBootstrap.installationFailed("premain:" + error.getClass().getName()); }
            catch (LinkageError ignoredFailure) { /* Missing helper means no installed optimization. */ }
            report("inactive: " + error.getClass().getName());
        }
    }

    private static final class Transformer implements ClassFileTransformer {
        @Override
        public byte[] transform(ClassLoader loader, String name, Class<?> redefining,
                                ProtectionDomain domain, byte[] bytes) {
            if (!"sun/misc/URLClassPath".equals(name)
                    && !"org/springframework/boot/SpringApplication".equals(name)) return null;
            CtClass type = null;
            try {
                ClassPool pool = new ClassPool(false);
                pool.appendSystemPath();
                if (loader != null) pool.insertClassPath(new LoaderClassPath(loader));
                pool.insertClassPath(new ClassClassPath(StartupJarGateBootstrap.class));
                type = pool.makeClass(new ByteArrayInputStream(bytes));
                int sites = 0;
                if ("sun/misc/URLClassPath".equals(name)) {
                    for (String methodName : new String[]{"getResource", "findResource"}) {
                        CtMethod method = type.getDeclaredMethod(methodName,
                                new CtClass[]{pool.get("java.lang.String"), CtClass.booleanType});
                        final int[] count = new int[1];
                        final String expectedMethod = methodName;
                        method.instrument(new ExprEditor() {
                            @Override public void edit(MethodCall call) throws CannotCompileException {
                                if (call.getClassName().equals("sun.misc.URLClassPath$Loader")
                                        && call.getMethodName().equals(expectedMethod)) {
                                    count[0]++;
                                    call.replace("{ if (" + HELPER + ".allow(this, $0, $1)) $_ = $proceed($$); else $_ = null; }");
                                }
                            }
                        });
                        if (count[0] != 1) throw new CannotCompileException("Expected one original Loader call in " + methodName);
                        sites += count[0];
                    }
                } else {
                    CtMethod run = type.getDeclaredMethod("run", new CtClass[]{pool.get("java.lang.String[]")});
                    run.insertBefore("{ " + HELPER + ".enter(); }");
                    run.insertAfter("{ " + HELPER + ".exit(); }", true);
                }
                byte[] transformed = type.toBytecode();
                if ("sun/misc/URLClassPath".equals(name)) urlCallSites = sites;
                else {
                    StartupJarGateBootstrap.lifecycleInstalled();
                    report("SpringApplication.run installed: balanced scope");
                }
                return transformed;
            } catch (Exception | LinkageError error) {
                StartupJarGateBootstrap.installationFailed(name + ":" + error.getClass().getName());
                report("inactive: " + name + " transformation unsupported: " + error.toString());
                return null; // No partially generated bytecode is installed.
            } finally {
                if (type != null) type.detach();
            }
        }
    }

    private static void report(String message) {
        try { if (System.err != null) System.err.println("[HUSSAR-JAR-GATE] " + message); }
        catch (RuntimeException ignored) { /* Diagnostics cannot change application success/failure. */ }
    }
}
