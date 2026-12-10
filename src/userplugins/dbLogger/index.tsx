import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { openModal, ModalRoot, ModalHeader, ModalContent, ModalFooter, ModalCloseButton } from "@utils/modal";
import { Button } from "@components/Button";
import { Menu, React } from "@webpack/common";
import { findByProps } from "@webpack";
import definePlugin from "@utils/types";

const API_URL = "http://127.0.0.1:5050/add-user";
const API_SECRET = "MyLocalSecretKey_2026";

function showNotice(message: string, isError = false) {
    try {
        const Toasts = findByProps("show", "genId");
        if (Toasts?.show) {
            Toasts.show({
                message,
                type: isError ? (Toasts.Type?.FAILURE ?? 2) : (Toasts.Type?.SUCCESS ?? 1),
                id: Toasts.genId?.() ?? String(Date.now())
            });
            return;
        }
    } catch {}
    console.log(isError ? "[LocalDBUserSaver ERROR]" : "[LocalDBUserSaver]", message);
}

async function sendUserToLocalDB(user: any, category: string, note: string) {
    try {
        const response = await fetch(API_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Auth-Token": API_SECRET
            },
            body: JSON.stringify({
                id: user.id,
                username: user.username,
                globalName: user.globalName || user.username,
                avatar: user.avatar || null,
                category: category.trim() || "General",
                note: note.trim(),
                savedAt: new Date().toISOString()
            })
        });

        if (response.ok) {
            showNotice(`Saved ${user.username} (${category.trim() || "General"})`, false);
        } else {
            throw new Error("Local server returned non-200 status");
        }
    } catch {
        showNotice("Failed to reach local DB server on 127.0.0.1:5050", true);
    }
}

function SaveUserModal({ user, modalProps }: { user: any; modalProps: any; }) {
    const [category, setCategory] = React.useState("General");
    const [note, setNote] = React.useState("");
    const [submitting, setSubmitting] = React.useState(false);

    const handleSubmit = async (e?: any) => {
        if (e?.preventDefault) e.preventDefault();
        if (submitting) return;

        setSubmitting(true);
        await sendUserToLocalDB(user, category, note);
        setSubmitting(false);
        modalProps.onClose();
    };

    const inputStyle: React.CSSProperties = {
        width: "100%",
        padding: "8px 10px",
        borderRadius: "4px",
        border: "1px solid var(--input-border, #4f545c)",
        backgroundColor: "var(--input-background, #1e1f22)",
        color: "var(--text-normal, #f2f3f5)",
        fontSize: "14px",
        outline: "none",
        boxSizing: "border-box"
    };

    return (
        <ModalRoot {...modalProps}>
            <ModalHeader>
                <div style={{ fontWeight: 600, fontSize: "16px" }}>
                    Save User: {user.globalName || user.username} ({user.id})
                </div>
                <ModalCloseButton onClick={modalProps.onClose} />
            </ModalHeader>

            <form onSubmit={handleSubmit}>
                <ModalContent style={{ display: "flex", flexDirection: "column", gap: "14px", paddingTop: "12px", paddingBottom: "12px" }}>
                    <div>
                        <div style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", marginBottom: "6px", opacity: 0.85 }}>
                            Category / Tag
                        </div>
                        <input
                            type="text"
                            value={category}
                            onChange={e => setCategory(e.target.value)}
                            placeholder="e.g. Friend, Suspicious, Target, Dev..."
                            autoFocus
                            style={inputStyle}
                        />
                    </div>

                    <div>
                        <div style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", marginBottom: "6px", opacity: 0.85 }}>
                            Note
                        </div>
                        <input
                            type="text"
                            value={note}
                            onChange={e => setNote(e.target.value)}
                            placeholder="Write context or note about this user..."
                            style={inputStyle}
                        />
                    </div>
                </ModalContent>

                <ModalFooter style={{ gap: "8px" }}>
                    <Button
                        type="submit"
                        disabled={submitting}
                    >
                        {submitting ? "Saving..." : "Save to DB"}
                    </Button>
                    <Button
                        variant="link"
                        onClick={modalProps.onClose}
                        disabled={submitting}
                    >
                        Cancel
                    </Button>
                </ModalFooter>
            </form>
        </ModalRoot>
    );
}

const UserContextPatch: NavContextMenuPatchCallback = (children, { user }) => {
    if (!user) return;

    children.push(
        <Menu.MenuSeparator />,
        <Menu.MenuItem
            id="save-user-to-local-db"
            label="Save to Local DB"
            action={() => {
                openModal(modalProps => <SaveUserModal user={user} modalProps={modalProps} />);
            }}
        />
    );
};

export default definePlugin({
    name: "LocalDBUserSaver",
    description: "Adds a context menu option to save a user with a category and note to a local DB server",
    authors: [{ name: "u_ss", id: 861652966829719553n }],
    contextMenus: {
        "user-context": UserContextPatch
    }
});