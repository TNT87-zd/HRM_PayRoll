"""Create the first manager through the loopback-only setup API."""
from getpass import getpass
import json
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def main():
    username = input("Tên đăng nhập quản lý: ").strip()
    password = getpass("Mật khẩu quản lý (ít nhất 12 ký tự): ")
    if password != getpass("Nhập lại mật khẩu: "):
        raise SystemExit("Hai mật khẩu chưa khớp.")
    request = Request(
        "http://127.0.0.1:8000/api/auth/setup",
        data=json.dumps({"username": username, "password": password}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urlopen(request, timeout=15):
            print("Đã tạo tài khoản quản lý. Hãy đăng nhập bằng địa chỉ HTTPS của nhóm.")
    except HTTPError as error:
        if error.code == 409:
            raise SystemExit("Hệ thống đã có tài khoản. Hãy dùng tài khoản hiện có.") from None
        raise SystemExit(f"Không tạo được tài khoản (HTTP {error.code}). Kiểm tra tên và mật khẩu.") from None


if __name__ == "__main__":
    main()
